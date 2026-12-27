package bank

import (
	"crypto/hmac"
	"crypto/rand"
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"fmt"
	"slices"
	"strconv"
	"strings"
	"time"

	"sky-ledger/internal/modules/accounts"
	"sky-ledger/internal/modules/ledger/model"
	"sky-ledger/internal/platform/db"
	"sky-ledger/internal/platform/errs"
	"sky-ledger/internal/platform/httpx"
)

type Deps struct {
	GetForUpdate    func(db.Query, int64) (model.Transaction, error)
	CreateWithDedup func(*httpx.C, model.Input, string) (model.Transaction, bool, error)
	LockImport      func(db.Query, bool) error
}

func Register(a httpx.API, d Deps) {
	h := handler{d: d}
	files := a.WithLimit(7 << 20)
	files.ReadOnly().Route("POST", "/bank/inspect", bankInspect)
	files.SnapshotWhen(func([]byte) bool { return true }).Route("POST", "/bank/preview", bankPreview)
	files.Route("POST", "/bank/confirm", h.bankConfirm)
	a.Route("GET", "/bank/reports", bankReports)
	a.Route("GET", "/bank/reports/:id", bankDetail)
	a.Route("POST", "/bank/reports/:id/unlink", h.bankUnlink)
}

type handler struct {
	d Deps
}

var bankSigningKey = []byte(rand.Text())

// Sign the exact file, mapping and all displayed facts. Include the account
// revision even for entirely ignored reports so successful tokens are one-use.
func (r *bankReport) sign(c *httpx.C, req bankRequest, expires int64, nonce string) (string, error) {
	var batch, logID, balance int64
	if err := c.Q.QueryRow(`select coalesce((select max(id) from bank_reports where account_id=?),0),
		coalesce((select max(id) from account_logs where account_id=?),0),balance_cents from accounts where id=?`, r.AccountID, r.AccountID, r.AccountID).
		Scan(&batch, &logID, &balance); err != nil {
		return "", err
	}
	revision, err := db.ImportRevision(c.Q)
	if err != nil {
		return "", err
	}
	mac := hmac.New(sha256.New, bankSigningKey)
	err = json.NewEncoder(mac).Encode([]any{c.BookID, revision, expires, nonce, batch, logID, balance, req, r})
	if err != nil {
		return "", err
	}
	return strconv.FormatInt(expires, 10) + "." + nonce + "." + hex.EncodeToString(mac.Sum(nil)), nil
}

func bankExpired() error {
	return errs.Conflict("对账预览已过期或数据已变化，请重新核对")
}

func bankPreview(c *httpx.C) (any, error) {
	b, err := httpx.Bind[bankRequest](c)
	if err != nil {
		return nil, err
	}
	r, err := b.parse()
	if err != nil {
		return nil, err
	}
	if err = r.load(c.Q); err != nil {
		return nil, err
	}
	expiry := time.Now().UTC().Add(15 * time.Minute)
	r.Token, err = r.sign(c, b, expiry.Unix(), rand.Text())
	r.Expires = expiry.Format(time.RFC3339)
	return r, err
}

func (h handler) bankConfirm(c *httpx.C) (any, error) {
	b, err := httpx.Bind[bankConfirmation](c)
	if err != nil {
		return nil, err
	}
	t, rest, ok := strings.Cut(b.Token, ".")
	nonce, _, signed := strings.Cut(rest, ".")
	expiry, err := strconv.ParseInt(t, 10, 64)
	if !ok || !signed || nonce == "" || len(b.Token) > 160 || err != nil || expiry <= time.Now().Unix() {
		return nil, bankExpired()
	}
	r, err := b.parse()
	if err != nil {
		return nil, err
	}
	if err = h.d.LockImport(c.Q, false); err != nil {
		return nil, err
	}
	if err = r.load(c.Q); err != nil {
		return nil, err
	}
	want, err := r.sign(c, b.bankRequest, expiry, nonce)
	if err != nil {
		return nil, err
	}
	if expiry <= time.Now().Unix() || !hmac.Equal([]byte(want), []byte(b.Token)) {
		return nil, bankExpired()
	}
	if err = r.apply(c, h.d, b.Decisions); err != nil {
		return nil, err
	}
	if err = r.save(c); err != nil {
		return nil, err
	}
	return r, nil
}

func (r *bankReport) apply(c *httpx.C, d Deps, decisions []bankDecision) error {
	if len(decisions) != len(r.Lines) {
		return errs.BadRequest("请逐行核对并提交处理方式")
	}
	byLine := map[int]bankDecision{}
	for _, d := range decisions {
		byLine[d.LineNo] = d
	}
	byID := map[int64]*bankTx{}
	for i := range r.Transactions {
		t := &r.Transactions[i]
		byID[t.ID] = t
		if t.Status == "matched" {
			t.Status = "extra"
		}
	}
	var create []*bankLine
	for i := range r.Lines {
		ln := &r.Lines[i]
		d, ok := byLine[ln.LineNo]
		if !ok || d.Action != "link" && d.TransactionID != 0 {
			return errs.Invalid()
		}
		if ln.Locked && d.Action != "ignore" {
			return errs.Conflict("已对账或文件内重复的单号不能再次入账")
		}
		ln.Action = d.Action
		switch d.Action {
		case "ignore":
		case "link":
			tx := byID[d.TransactionID]
			if tx == nil || tx.Status == "linked" || !ln.compatible(*tx) {
				return errs.Conflict("关联流水已分配，或账户、方向、金额、日期不符")
			}
			tx.Status = "linked"
			ln.TransactionID = tx.ID
		case "create":
			create = append(create, ln)
		default:
			return errs.Invalid()
		}
	}
	// The export may be in reverse chronological order. Post purchases before
	// credits so that a full repayment can settle the imported debt.
	if r.Debt {
		slices.SortStableFunc(create, func(a, b *bankLine) int { return strings.Compare(a.Type, b.Type) })
	}
	for _, ln := range create {
		dec := byLine[ln.LineNo]
		targetID := r.AccountID
		if dec.AccountID != nil && *dec.AccountID > 0 {
			acc, err := accounts.Get(c.Q, *dec.AccountID)
			if err != nil || acc.IsArchived {
				return errs.BadRequest("目标入账账户不存在或已归档")
			}
			targetID = *dec.AccountID
			idCopy := targetID
			ln.AccountID = &idCopy
		}
		ch := strings.TrimSpace(dec.PaymentChannel)
		if ch == "" {
			ch = ln.PaymentChannel
		}
		extSource := fmt.Sprintf("bank:%d", targetID)
		if ch == "wechat" || ch == "alipay" {
			extSource = ch
			ln.PaymentChannel = ch
		}
		b := model.Input{AccountID: targetID, AmountCents: ln.Amount, Type: ln.Type, OccurredOn: ln.OccurredOn, Remark: ln.Remark,
			CategoryID: ln.CategoryID, Tags: model.Tags{"银行账单"}, ClientKey: "bank:" + ln.key, ExternalSource: extSource,
			ExternalRef: ln.Reference, ForceDuplicate: true}
		tx, exists, err := d.CreateWithDedup(c, b, "")
		if err != nil {
			return err
		}
		if exists {
			return errs.Conflict("该银行流水已经入账，请选择关联现有流水")
		}
		ln.TransactionID = tx.ID
		r.Imported++
		if targetID == r.AccountID {
			n := ln.Amount
			if (ln.Type == "expense") != r.Debt {
				n = -n
			}
			if r.Ledger, err = bankSum(r.Ledger, n); err != nil {
				return err
			}
		}
	}
	var err error
	r.Difference, err = bankSum(r.Closing, -r.Ledger)
	return err
}
