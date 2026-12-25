package ledger

import (
	"encoding/json"
	"maps"

	"sky-ledger/internal/platform/db"
	"sky-ledger/internal/platform/errs"
	"sky-ledger/internal/platform/httpx"

	"github.com/gin-gonic/gin"
)

func Register(a httpx.API) {
	a.Route("GET", "/transactions", list)
	a.Route("GET", "/transactions/duplicates", listDuplicates)
	a.Route("POST", "/transactions/sync", syncTransactions)
	a.Route("POST", "/transactions/:id/resolve-duplicate", resolveDuplicate)
	const rules = "/transactions/duplicate-ignore-rules"
	a.Route("GET", rules, listDuplicateRules)
	a.DeleteRow(rules, "duplicate_ignore_rules")
	a.Writes("/transactions", save)
	a.Route("DELETE", "/transactions/:id", func(c *httpx.C) (any, error) {
		if e := eraseWithBase(c, c.ID, expectedUpdatedAt(c, "")); e != nil {
			return nil, e
		}
		return httpx.OK()
	})
	a.Route("POST", "/transactions/batch-update", batchUpdate)
	a.Route("POST", "/transactions/batch-delete", batchDelete)
	a.Route("GET", "/transactions/:id/delete-preview", previewDelete)
	a.Route("POST", "/transactions/:id/delete-with-refunds", deleteWithRefunds)
	a.Route("GET", "/recurring/:id/resume-preview", previewRecurringResume)
	a.Route("POST", "/recurring/:id/resume", resumeRecurring)
	a.ReadOnly().Route("POST", "/recurring/run-due", func(c *httpx.C) (any, error) {
		n, e := RunDueRecurring(c.Request.Context(), c.DB, c.Now)
		return gin.H{"executed": n}, e
	})
	for table, action := range map[string]string{"templates": "apply", "recurring": "execute"} {
		path := "/" + table
		a.Route("GET", path, func(c *httpx.C) (any, error) {
			rows, e := db.Select[stored](c.Q, "select * from "+table+" order by id")
			if e != nil {
				return nil, e
			}
			out := make([]httpx.Patch, len(rows))
			for i, r := range rows {
				if json.Unmarshal([]byte(r.Body), &out[i]) != nil || out[i] == nil {
					return nil, errs.Invalid()
				}
				if e = out[i].Set("id", r.ID); e != nil {
					return nil, e
				}
			}
			return httpx.Items(out, nil)
		})
		a.Writes(path, func(c *httpx.C) (any, error) {
			b, e := httpx.Bind[httpx.Patch](c)
			if e != nil {
				return nil, e
			}
			wasPaused := false
			if c.ID > 0 {
				old, e := libraryForUpdate(c.Q, table, c.ID)
				if e != nil {
					return nil, e
				}
				var merged httpx.Patch
				if json.Unmarshal([]byte(old.Body), &merged) != nil || merged == nil {
					return nil, errs.Invalid()
				}
				if table == "recurring" {
					wasPaused = !patchBoolDefault(merged, "auto_enabled", true)
					protectRecurringCursor(merged, b, c.Today())
				}
				maps.Copy(merged, b)
				b = merged
			}
			if _, e = inputFrom(b); e != nil {
				return nil, e
			}
			if table == "recurring" {
				if e = prepareRecurring(b, c.Today(), wasPaused); e != nil {
					return nil, e
				}
			}
			raw, e := json.Marshal(b)
			if e != nil {
				return nil, e
			}
			p := httpx.Patch{}
			if e = p.Set("body", string(raw)); e != nil {
				return nil, e
			}
			id, e := p.Save(c.Q, table, c.ID, "body")
			if e != nil {
				return nil, e
			}
			uid, e := db.EnsureSyncUID(c.Q, table, id)
			if e != nil {
				return nil, e
			}
			if e = b.Set("id", id); e != nil {
				return nil, e
			}
			if e = appendLibrarySync(c, table, id, uid, "upsert", b); e != nil {
				return nil, e
			}
			return b, nil
		})
		a.Route("POST", path+"/:id/"+action, func(c *httpx.C) (any, error) {
			r, e := libraryForUpdate(c.Q, table, c.ID)
			if e != nil {
				return nil, e
			}
			var b httpx.Patch
			if json.Unmarshal([]byte(r.Body), &b) != nil || b == nil {
				return nil, errs.Invalid()
			}
			rule := maps.Clone(b)
			if e = b.Set("occurred_on", c.Today()); e != nil {
				return nil, e
			}
			if c.Request.ContentLength != 0 {
				p, e := httpx.Bind[httpx.Patch](c)
				if e != nil {
					return nil, e
				}
				maps.Copy(b, p)
			}
			v, e := inputFrom(b)
			if e != nil {
				return nil, e
			}
			if table == "recurring" {
				v.ForceDuplicate = true
			}
			tx, e := write(c, 0, v)
			if e != nil {
				return nil, e
			}
			if table == "recurring" {
				if e = advanceRuleIfDue(c, c.ID, rule, c.Today()); e != nil {
					return nil, e
				}
			}
			return tx, nil
		})
		a.Route("DELETE", path+"/:id", func(c *httpx.C) (any, error) {
			var uid string
			if e := c.Q.QueryRow("select sync_uid from "+table+" where id=?", c.ID).Scan(&uid); e != nil {
				return nil, e
			}
			out, e := c.Remove(table)
			if e != nil {
				return nil, e
			}
			if e = appendLibrarySync(c, table, c.ID, uid, "delete", nil); e != nil {
				return nil, e
			}
			return out, nil
		})
	}
	for _, register := range featureRoutes {
		register(a)
	}
}
