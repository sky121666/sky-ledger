package webhooks

import (
	"database/sql"
	"strings"

	"sky-ledger/internal/platform/db"
	"sky-ledger/internal/platform/errs"
	"sky-ledger/internal/platform/httpx"
)

const selectTokens = `select id,name,token_preview,default_account_id,enabled,last_used_at,use_count,created_at from webhook_tokens`

func scanToken(row interface{ Scan(...any) error }) (Token, error) {
	var t Token
	var enabled int
	err := row.Scan(&t.ID, &t.Name, &t.TokenPreview, &t.DefaultAccountID, &enabled, &t.LastUsedAt, &t.UseCount, &t.CreatedAt)
	t.Enabled = enabled == 1
	return t, err
}

func listTokens(q db.Query) ([]Token, error) {
	rows, err := q.Query(selectTokens + " order by id desc")
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	out := []Token{}
	for rows.Next() {
		t, err := scanToken(rows)
		if err != nil {
			return nil, err
		}
		out = append(out, t)
	}
	return out, rows.Err()
}

func getToken(q db.Query, id int64) (Token, error) {
	t, err := scanToken(q.QueryRow(selectTokens+" where id=?", id))
	if err == sql.ErrNoRows {
		return t, errs.NotFound("Token 不存在")
	}
	return t, err
}

func findActiveByPlain(q db.Query, plain string, lock bool) (Token, error) {
	if !strings.HasPrefix(strings.TrimSpace(plain), tokenPrefix) {
		return Token{}, errs.Unauthorized("Webhook Token 无效")
	}
	stmt := selectTokens + " where token_hash=? and enabled=1"
	if lock && db.IsPostgres(q) {
		stmt += " for update"
	}
	t, err := scanToken(q.QueryRow(stmt, hashToken(plain)))
	if err == sql.ErrNoRows {
		return Token{}, errs.Unauthorized("Webhook Token 无效或已停用")
	}
	return t, err
}

func createToken(c *httpx.C) (string, Token, error) {
	in, err := httpx.Bind[CreateTokenInput](c)
	if err != nil {
		return "", Token{}, err
	}
	name := strings.TrimSpace(in.Name)
	if name == "" {
		return "", Token{}, errs.Invalid()
	}
	if in.DefaultAccountID > 0 {
		var ok bool
		if err = c.Q.QueryRow("select exists(select 1 from accounts where id=? and is_archived=0)", in.DefaultAccountID).Scan(&ok); err != nil {
			return "", Token{}, err
		}
		if !ok {
			return "", Token{}, errs.BadRequest("默认账户不存在或已归档")
		}
	}
	plain, hash, preview, err := generateToken()
	if err != nil {
		return "", Token{}, err
	}
	id, err := db.Insert(c.Q,
		"insert into webhook_tokens(name,token_hash,token_preview,default_account_id,enabled,last_used_at,use_count,created_at) values(?,?,?,?,1,'',0,?)",
		name, hash, preview, in.DefaultAccountID, c.Stamp(),
	)
	if err != nil {
		return "", Token{}, err
	}
	tok, err := getToken(c.Q, id)
	return plain, tok, err
}

func patchToken(c *httpx.C) (Token, error) {
	in, err := httpx.Bind[PatchTokenInput](c)
	if err != nil {
		return Token{}, err
	}
	tok, err := getToken(c.Q, c.ID)
	if err != nil {
		return Token{}, err
	}
	if in.Name != nil {
		name := strings.TrimSpace(*in.Name)
		if name == "" {
			return Token{}, errs.Invalid()
		}
		tok.Name = name
	}
	if in.DefaultAccountID != nil {
		if *in.DefaultAccountID > 0 {
			var ok bool
			if err = c.Q.QueryRow("select exists(select 1 from accounts where id=? and is_archived=0)", *in.DefaultAccountID).Scan(&ok); err != nil {
				return Token{}, err
			}
			if !ok {
				return Token{}, errs.BadRequest("默认账户不存在或已归档")
			}
		}
		tok.DefaultAccountID = *in.DefaultAccountID
	}
	if in.Enabled != nil {
		tok.Enabled = *in.Enabled
	}
	enabled := 0
	if tok.Enabled {
		enabled = 1
	}
	if _, err = c.Q.Exec(
		"update webhook_tokens set name=?,default_account_id=?,enabled=? where id=?",
		tok.Name, tok.DefaultAccountID, enabled, tok.ID,
	); err != nil {
		return Token{}, err
	}
	return getToken(c.Q, tok.ID)
}
