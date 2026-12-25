package sharing

import (
	"encoding/json"
	"regexp"
	"strings"

	"sky-ledger/internal/modules/accounts"
	"sky-ledger/internal/modules/ledger/model"
	"sky-ledger/internal/platform/db"
	"sky-ledger/internal/platform/errs"
	"sky-ledger/internal/platform/httpx"
)

type Deps struct {
	Get              func(db.Query, int64) (model.Transaction, error)
	GetForUpdate     func(db.Query, int64) (model.Transaction, error)
	Touch            func(*httpx.C, model.Transaction) (model.Transaction, error)
	CreateWithDedup  func(*httpx.C, model.Input, string) (model.Transaction, bool, error)
	EraseWithHistory func(*httpx.C, []model.Transaction, string) error
	Order            string
}

func Register(a httpx.API, d Deps) {
	h := handler{d: d}
	const path = "/transactions/:id/sharing"
	a.Route("GET", "/transactions/sharing", h.listShares)
	a.Route("GET", path, h.getShare)
	a.Route("PUT", path, h.saveShare)
	a.Route("POST", path+"/receive", h.receiveShare)
	a.Route("POST", path+"/reverse", h.reverseShare)
	a.Route("POST", path+"/cancel", h.cancelShare)
}

type handler struct {
	d Deps
}

type shareVersion struct {
	Base     string `json:"base_updated_at"`
	Refunded *int64 `json:"base_refunded_cents"`
}

func (v shareVersion) check(tx model.Transaction) error {
	if v.Base == "" || v.Refunded == nil || v.Base != tx.UpdatedAt || *v.Refunded != tx.RefundedCents {
		return errs.Conflict("支出、退款或收款进度已变化，请刷新后再试")
	}
	return nil
}

func (h handler) lockShare(c *httpx.C) (shareDetail, error) {
	tx, err := h.d.GetForUpdate(c.Q, c.ID)
	if err != nil {
		return shareDetail{}, err
	}
	return readShare(c.Q, tx)
}

func (h handler) finishShare(c *httpx.C, tx model.Transaction) (any, error) {
	next, err := h.d.Touch(c, tx)
	if err != nil {
		return nil, err
	}
	return readShare(c.Q, next)
}

func (h handler) saveShare(c *httpx.C) (any, error) {
	req, err := httpx.Bind[struct {
		shareVersion
		Mode         string      `json:"mode"`
		Participants []sharePart `json:"participants"`
	}](c)
	if err != nil {
		return nil, err
	}
	state, err := h.lockShare(c)
	if err != nil {
		return nil, err
	}
	if err = req.check(state.Transaction); err != nil {
		return nil, err
	}
	for i := range req.Participants {
		req.Participants[i].Name = strings.TrimSpace(req.Participants[i].Name)
	}
	total, err := allocateShares(req.Mode, state.Basis, req.Participants, false)
	if err != nil {
		return nil, err
	}
	raw, err := json.Marshal(req.Participants)
	if err != nil {
		return nil, err
	}
	row := shareRow{TransactionID: c.ID, Mode: req.Mode, Basis: state.Basis, Expected: total, Parts: string(raw)}
	if state.Plan != nil {
		if _, err = row.progress(state.Plan.Receipts); err != nil {
			return nil, err
		}
	}
	_, err = c.Q.Exec(`insert into share_plans(transaction_id,mode,basis_cents,expected_cents,participants_json)
		values(?,?,?,?,?) on conflict(transaction_id) do update set mode=excluded.mode,basis_cents=excluded.basis_cents,
		expected_cents=excluded.expected_cents,participants_json=excluded.participants_json`,
		c.ID, row.Mode, row.Basis, row.Expected, row.Parts)
	if err != nil {
		return nil, err
	}
	saved, err := db.One[SyncRow](c.Q, "select id,sync_uid,transaction_id,mode,basis_cents,expected_cents,participants_json from share_plans where transaction_id=?", c.ID)
	if err != nil {
		return nil, err
	}
	uid, err := db.EnsureSyncUID(c.Q, "share_plans", saved.ID)
	if err != nil {
		return nil, err
	}
	saved.SyncUID = uid
	if err = appendSharePlanSync(c, saved.ID, uid, "upsert", &saved); err != nil {
		return nil, err
	}
	return h.finishShare(c, state.Transaction)
}

type shareConfirmation struct {
	shareVersion
	Confirmed bool `json:"confirmed"`
}

func (v shareConfirmation) requirePlan(h handler, c *httpx.C) (shareDetail, error) {
	if !v.Confirmed {
		return shareDetail{}, errs.BadRequest("请明确确认操作")
	}
	state, err := h.lockShare(c)
	if err != nil {
		return state, err
	}
	if state.Plan == nil {
		return state, errs.Conflict("计划已取消或不存在，请刷新")
	}
	return state, nil
}

const sharePrefix = "sharing/"
const postingShare = "ledger.sharing.posting"

var shareKey = regexp.MustCompile(`^[a-zA-Z0-9._:-]{1,120}$`)

func (h handler) receiveShare(c *httpx.C) (any, error) {
	req, err := httpx.Bind[struct {
		shareConfirmation
		sharePart
		AccountID  int64  `json:"account_id"`
		OccurredOn string `json:"occurred_on"`
	}](c)
	if err != nil {
		return nil, err
	}
	key := c.GetHeader("Idempotency-Key")
	if !shareKey.MatchString(key) {
		return nil, errs.BadRequest("请提供有效的收款幂等键")
	}
	key = sharePrefix + key
	state, err := req.requirePlan(h, c)
	if err != nil {
		return nil, err
	}
	// The parent lock serializes even two identical requests. Replay before
	// checking the version, but only for the exact same live receipt.
	for _, rc := range state.Plan.Receipts {
		if rc.ClientKey != key {
			continue
		}
		if rc.Name != req.Name || rc.Amount != req.Amount || rc.AccountID != req.AccountID || rc.OccurredOn != req.OccurredOn {
			return nil, errs.Conflict("该收款幂等键已用于其他回款")
		}
		return state, nil
	}
	if err = req.check(state.Transaction); err != nil {
		return nil, err
	}
	member := state.Plan.member(req.Name)
	if member == nil || req.Amount <= 0 || req.Amount > member.Remaining {
		return nil, errs.BadRequest("请选择收款对象，金额必须为正且不超过本人的待收金额")
	}
	if err = accounts.Lock(c.Q, req.AccountID); err != nil {
		return nil, err
	}
	account, err := accounts.Get(c.Q, req.AccountID)
	if err != nil {
		return nil, err
	}
	if account.IsArchived {
		return nil, errs.BadRequest("收款账户已归档")
	}
	label := map[string]string{"reimbursement": "报销", "advance": "垫付返还", "equal": "AA 回款", "custom": "AA 回款"}
	input := model.Input{Type: "income", AmountCents: req.Amount, AccountID: req.AccountID, OccurredOn: req.OccurredOn,
		RefundOfID: &state.Transaction.ID, ExcludeFromStats: state.Transaction.ExcludeFromStats, ClientKey: key,
		Remark: label[state.Plan.Mode] + " · " + member.Name}
	c.Set(postingShare, key)
	defer c.Set(postingShare, "")
	refund, dup, err := h.d.CreateWithDedup(c, input, "")
	if err != nil {
		return nil, err
	}
	if dup {
		return nil, errs.Conflict("该收款幂等键已被使用，请核对流水")
	}
	_, err = c.Q.Exec("insert into share_receipts(plan_id,refund_id,name) values(?,?,?)", state.Plan.ID, refund.ID, member.Name)
	if err != nil {
		return nil, err
	}
	return h.finishShare(c, state.Transaction)
}

func (h handler) reverseShare(c *httpx.C) (any, error) {
	req, err := httpx.Bind[struct {
		shareConfirmation
		RefundID int64 `json:"refund_id"`
	}](c)
	if err != nil {
		return nil, err
	}
	state, err := req.requirePlan(h, c)
	if err != nil {
		return nil, err
	}
	if err = req.check(state.Transaction); err != nil {
		return nil, err
	}
	for _, rc := range state.Plan.Receipts {
		if rc.RefundID != req.RefundID {
			continue
		}
		refund, e := h.d.GetForUpdate(c.Q, rc.RefundID)
		if e != nil {
			return nil, e
		}
		if _, e = c.Q.Exec("delete from share_receipts where plan_id=? and refund_id=?", state.Plan.ID, refund.ID); e != nil {
			return nil, e
		}
		if e = h.d.EraseWithHistory(c, []model.Transaction{refund}, "undo"); e != nil {
			return nil, e
		}
		return h.finishShare(c, state.Transaction)
	}
	return nil, errs.Conflict("该回款不属于当前计划或已撤销")
}

func (h handler) cancelShare(c *httpx.C) (any, error) {
	req, err := httpx.Bind[shareConfirmation](c)
	if err != nil {
		return nil, err
	}
	state, err := req.requirePlan(h, c)
	if err != nil {
		return nil, err
	}
	if err = req.check(state.Transaction); err != nil {
		return nil, err
	}
	// Remove tracking only. Actual money stays in ordinary linked refunds.
	var uid string
	_ = c.Q.QueryRow("select sync_uid from share_plans where id=?", state.Plan.ID).Scan(&uid)
	if _, err = c.Q.Exec("delete from share_plans where id=?", state.Plan.ID); err != nil {
		return nil, err
	}
	if err = appendSharePlanSync(c, state.Plan.ID, uid, "delete", nil); err != nil {
		return nil, err
	}
	return h.finishShare(c, state.Transaction)
}
