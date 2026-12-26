package ops

import (
	"bytes"
	"encoding/json"
	"errors"
	"strings"
	"testing"
	"time"

	"sky-ledger/internal/modules/identity"
	"sky-ledger/internal/platform/db"
	"sky-ledger/internal/platform/errs"
	"sky-ledger/internal/platform/httpx"
)

func TestArchiveRemoteBookScopeAndPrivateState(t *testing.T) {
	d, err := db.Open(":memory:")
	if err != nil {
		t.Fatal(err)
	}
	defer d.Close()
	c := &httpx.C{DB: d, Q: d.RO, BookID: strings.Repeat("a", 32), Now: time.Now()}
	prefs, err := json.Marshal(identity.DefaultPreferences())
	if err != nil {
		t.Fatal(err)
	}
	if _, err = d.RW.Exec("insert into preferences(id,body) values(1,?)", string(prefs)); err != nil {
		t.Fatal(err)
	}
	for _, stmt := range []string{
		"insert into users(id,username,display_name,password,created_at) values(1,'owner','Owner','private-password','')",
		"insert into auth_sessions(user_id,epoch,token_hash,key_tag,device_name,platform,created_at,last_active_at,expires_at) values(1,0,'private-session','tag','device','web','','','')",
		"insert into books(id,name,kind,created_at) values('aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa','private-book','family','')",
		"insert into book_members(book_id,name,role,session_hash,created_at,expires_at) values('aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa','guest','viewer','private-member','','')",
		"insert into providers(name,base_url,model,api_key) values('model','https://example.invalid','m','private-provider')",
		"insert into remote_backup_config(id,revision,sealed) values(1,'r','private-remote')",
		"insert into accounts(id,name,type,initial_balance_cents,balance_cents) values(1,'credit','credit',100,100)",
		"insert into card_settings(id,statement_day,due_day,minimum_bps,minimum_floor_cents,opening_cents,manual_minimum_cents,manual_statement_on,version) values(1,12,22,1,9007199254740993,100,0,'',1)",
	} {
		if _, err = d.RW.Exec(stmt); err != nil {
			t.Fatal(err)
		}
	}

	raw, err := exportArchive(c)
	if err != nil {
		t.Fatal(err)
	}
	if bytes.Contains(raw, []byte("private-")) || bytes.Contains(raw, []byte("api_key")) ||
		!bytes.Contains(raw, []byte(`"minimum_floor_cents":9007199254740993`)) {
		t.Fatal("backup disclosed a private field or truncated integer cents")
	}
	if err = d.WithTx(t.Context(), func(tx *db.Tx) error { return clearBusiness(tx) }); err != nil {
		t.Fatal(err)
	}
	restoreTo := func(book string, content []byte) error {
		return d.WithTx(t.Context(), func(tx *db.Tx) error {
			scope := *c
			scope.Q, scope.BookID = tx, book
			_, e := restoreArchive(&scope, content)
			return e
		})
	}
	legacy := bytes.Replace(raw, []byte(`"book_id":"`+c.BookID+`",`), nil, 1)
	for _, tc := range []struct {
		book string
		raw  []byte
	}{
		{"main", raw}, {strings.Repeat("b", 32), raw}, {c.BookID, legacy}, {"main", legacy},
		{c.BookID, append(bytes.Clone(raw), []byte(" {}")...)},
		{c.BookID, append([]byte(`{"book_id":"main",`), raw[1:]...)},
		{c.BookID, bytes.Replace(raw, []byte(`"base_url":`), []byte(`"api_key":"supplied","base_url":`), 1)},
	} {
		var bad *errs.AppError
		if err = restoreTo(tc.book, tc.raw); !errors.As(err, &bad) || bad.Status != 400 {
			t.Fatalf("invalid restore returned %v", err)
		}
	}
	var count int
	if err = d.RO.QueryRow("select count(*) from accounts").Scan(&count); err != nil || count != 0 {
		t.Fatalf("invalid restore wrote data: %v count=%d", err, count)
	}
	if err = restoreTo(c.BookID, raw); err != nil {
		t.Fatal(err)
	}
	var ok bool
	err = d.RO.QueryRow(`select (select password from users)='private-password'
		and (select token_hash from auth_sessions)='private-session'
		and (select name from books)='private-book'
		and (select session_hash from book_members)='private-member'
		and (select api_key from providers)='private-provider'
		and (select sealed from remote_backup_config)='private-remote'
		and (select minimum_floor_cents from card_settings)=9007199254740993`).Scan(&ok)
	if err != nil || !ok {
		t.Fatalf("private state or integer cents changed: %v", err)
	}
}

func TestValidateArchiveRowsLegacyMissingSyncUID(t *testing.T) {
	d, err := db.Open(":memory:")
	if err != nil {
		t.Fatal(err)
	}
	defer d.Close()
	c := &httpx.C{DB: d, Q: d.RO, BookID: "main", Now: time.Now()}
	prefs, err := json.Marshal(identity.DefaultPreferences())
	if err != nil {
		t.Fatal(err)
	}
	if _, err = d.RW.Exec("insert into preferences(id,body) values(1,?)", string(prefs)); err != nil {
		t.Fatal(err)
	}
	for _, stmt := range []string{
		"insert into accounts(id,name,type,initial_balance_cents,balance_cents,sync_uid) values(1,'credit','credit',100,100,'acc-uid-1')",
		"insert into card_settings(id,statement_day,due_day,minimum_bps,minimum_floor_cents,opening_cents,manual_minimum_cents,manual_statement_on,version,sync_uid) values(1,12,22,1000,10000,100,0,'',1,'card-uid-1')",
		"insert into savings_goals(id,client_key,name,target_cents,due_on,version,sync_uid) values(1,'goal-key-1','应急金',100000,'2027-01-01',1,'goal-uid-1')",
	} {
		if _, err = d.RW.Exec(stmt); err != nil {
			t.Fatal(err)
		}
	}

	raw, err := exportArchive(c)
	if err != nil {
		t.Fatal(err)
	}
	var doc backup
	if err = json.Unmarshal(raw, &doc); err != nil {
		t.Fatal(err)
	}
	// Simulate V8/V9/V10 legacy backup: omit sync_uid on card_settings and set sync_uid=null on savings_goals.
	delete(doc.Data["card_settings"][0], "sync_uid")
	doc.Data["savings_goals"][0]["sync_uid"] = json.RawMessage("null")
	if err = validateArchiveRows(d.RO, doc); err != nil {
		t.Fatalf("validateArchiveRows failed on legacy backup missing sync_uid: %v", err)
	}
	if string(doc.Data["card_settings"][0]["sync_uid"]) != `""` {
		t.Fatalf("expected card_settings sync_uid backfilled to empty string, got %s", doc.Data["card_settings"][0]["sync_uid"])
	}
	if string(doc.Data["savings_goals"][0]["sync_uid"]) != `""` {
		t.Fatalf("expected savings_goals sync_uid backfilled to empty string, got %s", doc.Data["savings_goals"][0]["sync_uid"])
	}

	// Re-encode with missing/null sync_uid and verify full restoreArchive succeeds.
	delete(doc.Data["card_settings"][0], "sync_uid")
	doc.Data["savings_goals"][0]["sync_uid"] = json.RawMessage("null")
	legacyRaw, err := json.Marshal(doc)
	if err != nil {
		t.Fatal(err)
	}
	if err = d.WithTx(t.Context(), func(tx *db.Tx) error { return clearBusiness(tx) }); err != nil {
		t.Fatal(err)
	}
	if err = d.WithTx(t.Context(), func(tx *db.Tx) error {
		scope := *c
		scope.Q = tx
		_, e := restoreArchive(&scope, legacyRaw)
		return e
	}); err != nil {
		t.Fatalf("restoreArchive failed on legacy backup missing sync_uid: %v", err)
	}
	var cardCount, goalCount int
	if err = d.RO.QueryRow("select (select count(*) from card_settings),(select count(*) from savings_goals)").Scan(&cardCount, &goalCount); err != nil || cardCount != 1 || goalCount != 1 {
		t.Fatalf("expected restored extension rows, got card=%d goal=%d err=%v", cardCount, goalCount, err)
	}
}
