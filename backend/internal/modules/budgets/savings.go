package budgets

import (
	"strings"

	"sky-ledger/internal/platform/db"
	"sky-ledger/internal/platform/errs"
	"sky-ledger/internal/platform/httpx"
)

type goalInput struct {
	Name    string `json:"name"`
	Target  int64  `json:"target_cents"`
	Due     string `json:"due_on"`
	Version int64  `json:"version"`
	Key     string `json:"client_key,omitempty"`
}

type savingsGoal struct {
	goalInput
	ID        int64          `json:"id"`
	SyncUID   string         `json:"sync_uid,omitempty"`
	Saved     int64          `json:"saved_cents"`
	Completed bool           `json:"completed"`
	Entries   []savingsEntry `json:"entries"`
}

type savingsEntry struct {
	ID       int64  `json:"id"`
	GoalID   int64  `json:"goal_id"`
	Amount   int64  `json:"amount_cents"`
	Occurred string `json:"occurred_on"`
	Note     string `json:"note"`
	Revoked  bool   `json:"revoked"`
	Key      string `json:"-" db:"client_key"`
}

func (b goalInput) valid() bool {
	return b.Name != "" && validText(b.Name, 60) && b.Target > 0 && b.Target <= maxPlanCents && (b.Due == "" || validDay(b.Due))
}

// Progress is derived only from non-revoked entries. These are annotations,
// never balances, transfers or a second income stream.
func loadGoals(q db.Query, id int64) ([]savingsGoal, error) {
	goalSQL, entrySQL := "select * from savings_goals", "select * from savings_entries"
	var args []any
	if id != 0 {
		goalSQL += " where id=?"
		entrySQL += " where goal_id=?"
		args = []any{id}
	}
	goals, err := db.Select[savingsGoal](q, goalSQL+" order by id desc", args...)
	if err != nil {
		return nil, err
	}
	entries, err := db.Select[savingsEntry](q, entrySQL+" order by occurred_on desc,id desc", args...)
	if err != nil {
		return nil, err
	}
	index := map[int64]*savingsGoal{}
	for i := range goals {
		g := &goals[i]
		if !g.valid() || !planKey.MatchString(g.Key) {
			return nil, errs.Invalid()
		}
		g.Key = ""
		g.Entries = []savingsEntry{}
		index[g.ID] = g
	}
	for _, e := range entries {
		g := index[e.GoalID]
		if g == nil || !planKey.MatchString(e.Key) || !validDay(e.Occurred) || !validText(e.Note, 120) || e.Amount <= 0 || e.Amount > maxPlanCents {
			return nil, errs.Invalid()
		}
		g.Entries = append(g.Entries, e)
		if !e.Revoked {
			if e.Amount > g.Target-g.Saved {
				return nil, errs.BadRequest("累计存入不能超过目标金额")
			}
			g.Saved += e.Amount
			g.Completed = g.Saved == g.Target
		}
	}
	return goals, nil
}

func listGoals(c *httpx.C) (any, error) { return httpx.Items(loadGoals(c.Q, 0)) }

func currentGoal(c *httpx.C) (any, error) {
	goals, err := loadGoals(c.Q, c.ID)
	if err != nil {
		return nil, err
	}
	if len(goals) == 0 {
		return nil, errs.NotFound("目标不存在")
	}
	return goals[0], nil
}

func saveGoal(c *httpx.C) (any, error) {
	b, err := httpx.Bind[goalInput](c)
	if err != nil {
		return nil, err
	}
	b.Name = strings.TrimSpace(b.Name)
	if !b.valid() {
		return nil, errs.Invalid()
	}
	if c.ID == 0 {
		if !planKey.MatchString(b.Key) || b.Version != 0 {
			return nil, errs.Invalid()
		}
		c.ID, err = db.Insert(c.Q, "insert into savings_goals(client_key,name,target_cents,due_on,version) values(?,?,?,?,1)", b.Key, b.Name, b.Target, b.Due)
	} else {
		if b.Key != "" || b.Version < 1 {
			return nil, errs.Invalid()
		}
		err = checkChanged(c.Q.Exec(`update savings_goals set name=?,target_cents=?,due_on=?,version=version+1 where id=? and version=?`, b.Name, b.Target, b.Due, c.ID, b.Version))
	}
	if err != nil {
		return nil, err
	}
	// A target lowered below the current sum fails here and rolls back.
	return finishGoalWrite(c)
}

func finishGoalWrite(c *httpx.C) (any, error) {
	out, err := currentGoal(c)
	if err != nil {
		return nil, err
	}
	uid, err := db.EnsureSyncUID(c.Q, "savings_goals", c.ID)
	if err != nil {
		return nil, err
	}
	if err := appendSavingsGoalSync(c, c.ID, uid, "upsert"); err != nil {
		return nil, err
	}
	return out, nil
}

func claimGoal(c *httpx.C, version int64) error {
	if version < 1 {
		return errs.Invalid()
	}
	return checkChanged(c.Q.Exec("update savings_goals set version=version+1 where id=? and version=?", c.ID, version))
}

func addSavings(c *httpx.C) (any, error) {
	b, err := httpx.Bind[struct {
		Version  int64  `json:"version"`
		Key      string `json:"client_key"`
		Amount   int64  `json:"amount_cents"`
		Occurred string `json:"occurred_on"`
		Note     string `json:"note"`
	}](c)
	if err != nil {
		return nil, err
	}
	b.Note = strings.TrimSpace(b.Note)
	if !planKey.MatchString(b.Key) || b.Amount < 1 || b.Amount > maxPlanCents || !validDay(b.Occurred) || b.Occurred > c.Today() || !validText(b.Note, 120) {
		return nil, errs.Invalid()
	}
	if err = claimGoal(c, b.Version); err != nil {
		return nil, err
	}
	if _, err = c.Q.Exec(`insert into savings_entries(goal_id,client_key,amount_cents,occurred_on,note,revoked) values(?,?,?,?,?,0)`, c.ID, b.Key, b.Amount, b.Occurred, b.Note); err != nil {
		return nil, err
	}
	c.StatusCode = 201
	return finishGoalWrite(c)
}

func revokeSavings(c *httpx.C) (any, error) {
	b, err := httpx.Bind[struct {
		Version int64 `json:"version"`
		EntryID int64 `json:"entry_id"`
	}](c)
	if err != nil {
		return nil, err
	}
	if b.EntryID < 1 {
		return nil, errs.Invalid()
	}
	if err = claimGoal(c, b.Version); err != nil {
		return nil, err
	}
	if err = checkChanged(c.Q.Exec("update savings_entries set revoked=1 where id=? and goal_id=? and revoked=0", b.EntryID, c.ID)); err != nil {
		return nil, err
	}
	return finishGoalWrite(c)
}
