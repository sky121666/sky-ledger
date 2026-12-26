package serverapp

import (
	"context"
	"errors"
	"net/http"
	"strings"
	"sync"
	"time"

	"sky-ledger/internal/platform/db"
	"sky-ledger/internal/platform/errs"
)

const (
	defaultSyncPollInterval = 30 * time.Second
	defaultSyncDebounce     = 2 * time.Second
	maxSyncBackoff          = 60 * time.Second
	syncPushBatchSize       = 100
	syncPullPageSize        = 500
)

type localSyncEngine struct {
	dataDir      string
	root         *db.DB
	storeForBook func(context.Context, string) (*db.DB, func(), error)
	client       *http.Client
	pollInterval time.Duration
	debounce     time.Duration
	deviceName   string
	platform     string
	events       *eventRing
	onPulled     func(bookID string, pulled int)

	lifecycleMu sync.Mutex
	loopCancel  context.CancelFunc
	loopDone    chan struct{}
	paused      bool
	closed      bool
	notifyCh    chan struct{}

	syncMu  sync.Mutex
	stateMu sync.RWMutex
	state   localSyncState
	syncing bool
}

func newLocalSyncEngine(dataDir string, root *db.DB, storeForBook func(context.Context, string) (*db.DB, func(), error)) (*localSyncEngine, error) {
	return newLocalSyncEngineWithOptions(dataDir, root, storeForBook, "", "", nil, nil)
}

func newLocalSyncEngineWithOptions(
	dataDir string,
	root *db.DB,
	storeForBook func(context.Context, string) (*db.DB, func(), error),
	deviceName, platform string,
	events *eventRing,
	onPulled func(bookID string, pulled int),
) (*localSyncEngine, error) {
	st, err := loadLocalSyncStateWithPlatform(dataDir, platform)
	if err != nil {
		return nil, err
	}
	return &localSyncEngine{
		dataDir:      dataDir,
		root:         root,
		storeForBook: storeForBook,
		client: &http.Client{
			Timeout: 20 * time.Second,
			CheckRedirect: func(*http.Request, []*http.Request) error {
				return errSyncRedirectNotAllowed
			},
		},
		pollInterval: defaultSyncPollInterval,
		debounce:     defaultSyncDebounce,
		deviceName:   strings.TrimSpace(deviceName),
		platform:     strings.TrimSpace(platform),
		events:       events,
		onPulled:     onPulled,
		notifyCh:     make(chan struct{}, 1),
		state:        st,
	}, nil
}

func (e *localSyncEngine) NotifyLocalWrite() {
	select {
	case e.notifyCh <- struct{}{}:
	default:
	}
}

func (e *localSyncEngine) loop(loopCtx context.Context, immediate bool) {
	ticker := time.NewTicker(e.pollInterval)
	defer ticker.Stop()
	var debounceTimer *time.Timer
	var debounceCh <-chan time.Time
	backoff := time.Duration(0)
	var nextAllowed time.Time

	trySync := func() {
		e.stateMu.RLock()
		active := e.state.Enabled && e.state.configured()
		e.stateMu.RUnlock()
		if !active || time.Now().Before(nextAllowed) {
			return
		}
		if _, err := e.Run(loopCtx); err != nil {
			if backoff == 0 {
				backoff = 5 * time.Second
			} else {
				backoff = min(backoff*2, maxSyncBackoff)
			}
			nextAllowed = time.Now().Add(backoff)
			return
		}
		backoff = 0
		nextAllowed = time.Time{}
	}

	if immediate {
		trySync()
	}

	for {
		select {
		case <-loopCtx.Done():
			if debounceTimer != nil {
				debounceTimer.Stop()
			}
			return
		case <-e.notifyCh:
			if debounceTimer == nil {
				debounceTimer = time.NewTimer(e.debounce)
			} else {
				if !debounceTimer.Stop() {
					select {
					case <-debounceTimer.C:
					default:
					}
				}
				debounceTimer.Reset(e.debounce)
			}
			debounceCh = debounceTimer.C
		case <-debounceCh:
			debounceCh = nil
			trySync()
		case <-ticker.C:
			trySync()
		}
	}
}

func (e *localSyncEngine) Status(ctx context.Context) LocalSyncStatus {
	e.stateMu.RLock()
	st := e.state.clone()
	syncing := e.syncing
	e.stateMu.RUnlock()
	return e.buildStatus(ctx, st, syncing)
}

func (e *localSyncEngine) Configure(ctx context.Context, req LocalSyncConfigRequest) (LocalSyncStatus, error) {
	e.syncMu.Lock()
	defer e.syncMu.Unlock()

	e.stateMu.RLock()
	st := e.state.clone()
	e.stateMu.RUnlock()

	if !req.Enabled {
		st.Enabled = false
		st.TokenEnc = ""
		st.LastError = ""
		if err := saveLocalSyncState(e.dataDir, st); err != nil {
			return LocalSyncStatus{}, err
		}
		e.stateMu.Lock()
		e.state = st
		e.stateMu.Unlock()
		return e.emitStatus(ctx, st, false), nil
	}

	remoteURL := strings.TrimSpace(req.RemoteURL)
	plainToken := strings.TrimSpace(req.Token)
	if strings.TrimSpace(req.PairingLink) != "" {
		srvURL, code, err := parsePairingLink(req.PairingLink)
		if err != nil {
			return LocalSyncStatus{}, err
		}
		tok, err := exchangePairingCode(ctx, e.client, srvURL, code, e.deviceName, e.platform)
		if err != nil {
			return LocalSyncStatus{}, err
		}
		remoteURL = srvURL
		plainToken = tok
	} else {
		var err error
		remoteURL, err = normalizeRemoteURL(remoteURL)
		if err != nil {
			return LocalSyncStatus{}, err
		}
	}
	bookID := strings.TrimSpace(req.BookID)
	if bookID == "" {
		bookID = "main"
	}
	tokenEnc := st.TokenEnc
	if plainToken != "" {
		var err error
		tokenEnc, err = encryptSyncToken(e.root.Vault(), plainToken)
		if err != nil {
			return LocalSyncStatus{}, err
		}
	} else if remoteURL != st.RemoteURL || tokenEnc == "" {
		return LocalSyncStatus{}, errs.BadRequest("请提供访问令牌或配对链接")
	}

	if remoteURL != st.RemoteURL || bookID != st.BookID {
		st.BookEpoch = ""
		st.LastPulledSeq = 0
		st.LastPushedSeq = 0
		st.ConflictCount = 0
		st.IDMap.clear()
		st.TxBaseVersions = map[int64]string{}
	}
	st.RemoteURL = remoteURL
	st.TokenEnc = tokenEnc
	st.BookID = bookID
	st.Enabled = true
	st.LastError = ""
	if err := saveLocalSyncState(e.dataDir, st); err != nil {
		return LocalSyncStatus{}, err
	}
	e.stateMu.Lock()
	e.state = st
	e.stateMu.Unlock()
	e.NotifyLocalWrite()
	return e.emitStatus(ctx, st, false), nil
}

func (e *localSyncEngine) Run(ctx context.Context) (LocalSyncRunResult, error) {
	e.syncMu.Lock()
	defer e.syncMu.Unlock()

	e.stateMu.Lock()
	st := e.state.clone()
	if !st.Enabled || !st.configured() {
		e.stateMu.Unlock()
		return LocalSyncRunResult{Status: e.buildStatus(ctx, st, false), Conflicts: []LocalSyncConflict{}}, errs.BadRequest("本地同步尚未配置或未启用")
	}
	e.syncing = true
	e.stateMu.Unlock()
	e.emitStatus(ctx, st, true)

	defer func() {
		e.stateMu.Lock()
		e.syncing = false
		e.stateMu.Unlock()
	}()

	token, err := decryptSyncToken(e.root.Vault(), st.TokenEnc)
	if err != nil {
		return e.failRun(ctx, st, err)
	}
	store, release, err := e.bookStore(ctx, st.BookID)
	if err != nil {
		return e.failRun(ctx, st, err)
	}
	defer release()
	if st.BookEpoch == "" {
		remoteStatus, err := e.fetchCloudStatus(ctx, st, token)
		if err != nil {
			return e.failRun(ctx, st, err)
		}
		st.BookEpoch = remoteStatus.BookEpoch
	}

	pushed, conflicts, err := e.pushLocalChanges(ctx, store, &st, token)
	if errors.Is(err, errSyncResetRequired) {
		st.BookEpoch = ""
		st.LastPulledSeq = 0
		st.IDMap.clear()
		st.TxBaseVersions = map[int64]string{}
		if mapErr := e.syncRemoteBaseMaps(ctx, store, &st, token); mapErr != nil {
			return e.failRun(ctx, st, mapErr)
		}
		pulled, pullErr := e.pullRemoteChanges(ctx, store, &st, token)
		if pullErr != nil {
			return e.failRun(ctx, st, pullErr)
		}
		pushed2, conflicts2, pushErr := e.pushLocalChanges(ctx, store, &st, token)
		if pushErr != nil {
			return e.failRun(ctx, st, pushErr)
		}
		return e.finishRun(ctx, st, pushed+pushed2, pulled, append(conflicts, conflicts2...))
	}
	if err != nil {
		return e.failRun(ctx, st, err)
	}

	pulled, err := e.pullRemoteChanges(ctx, store, &st, token)
	if errors.Is(err, errSyncResetRequired) {
		st.BookEpoch = ""
		st.LastPulledSeq = 0
		st.IDMap.clear()
		st.TxBaseVersions = map[int64]string{}
		if mapErr := e.syncRemoteBaseMaps(ctx, store, &st, token); mapErr != nil {
			return e.failRun(ctx, st, mapErr)
		}
		pulled, err = e.pullRemoteChanges(ctx, store, &st, token)
	}
	if err != nil {
		return e.failRun(ctx, st, err)
	}
	return e.finishRun(ctx, st, pushed, pulled, conflicts)
}
