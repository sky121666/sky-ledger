package ops

import (
	"crypto/rand"
	"math"
	"strconv"
	"time"

	"sky-ledger/internal/platform/auth"
	"sky-ledger/internal/platform/db"
	"sky-ledger/internal/platform/errs"
	"sky-ledger/internal/platform/httpx"

	"github.com/gin-gonic/gin"
)

var remoteExpired = errs.Conflict("预览已失效或账本已更新，请重新预览")

func (in remoteInput) ticket(c *httpx.C) string {
	id := strconv.FormatInt(auth.SessionID(c.Context), 10)
	return remoteDigest([]byte(id + "\n" + currentBook(c) + "\n" + in.Revision + "\n" + in.Name + "\n" + in.Token))
}

func checkRemotePreview(c *httpx.C, in remoteInput) error {
	var valid bool
	err := c.Q.QueryRow(`select exists(select 1 from remote_backup_config
		where id=1 and revision=? and preview_hash=? and preview_until>?)`, in.Revision, in.ticket(c), time.Now().Unix()).Scan(&valid)
	if err != nil {
		return err
	}
	if !valid {
		return remoteExpired
	}
	return nil
}

// Hash a stable local export as well as the downloaded object. Another device
// may have posted a transaction while the confirmation dialog was open.
func remoteLocalDigest(c *httpx.C) (string, error) {
	view := *c
	view.Now = time.Unix(0, 0)
	// This snapshot is only a change detector. A large local ledger must
	// still be able to restore a smaller archive.
	raw, err := encodeArchive(&view, math.MaxInt)
	if err != nil {
		return "", err
	}
	revision, err := db.ImportRevision(c.Q)
	if err != nil {
		return "", err
	}
	return remoteDigest(append(raw, revision...)), nil
}

func previewRemote(c *httpx.C, root *db.DB, in remoteInput, file remoteFile, raw []byte) (any, error) {
	counts, err := inspectRemote(c, file, raw)
	if err != nil {
		return nil, err
	}
	in.Token = rand.Text()
	until := time.Now().UTC().Add(10 * time.Minute)
	err = remoteWrite(c, root, func(view *httpx.C) error {
		if err := lockBusiness(view.Q); err != nil {
			return err
		}
		if err := countPreservedChannels(view.Q, counts); err != nil {
			return err
		}
		local, err := remoteLocalDigest(view)
		if err != nil {
			return err
		}
		result, err := view.Q.Exec(`update remote_backup_config set preview_hash=?,preview_until=?,source_digest=?
			where id=1 and revision=?`, in.ticket(c), until.Unix(), local, in.Revision)
		return remoteAffected(result, err, remoteChanged)
	})
	return gin.H{"file": file, "book_id": currentBook(c), "counts": counts, "token": in.Token, "expires_at": until.Format(time.RFC3339)}, err
}

func restoreRemote(c *httpx.C, root *db.DB, in remoteInput, raw []byte) (map[string]int, error) {
	var counts map[string]int
	err := remoteWrite(c, root, func(view *httpx.C) error {
		if err := lockBusiness(view.Q); err != nil {
			return err
		}
		local, err := remoteLocalDigest(view)
		if err != nil {
			return err
		}
		result, err := view.Q.Exec(`update remote_backup_config set preview_hash='',preview_until=0,source_digest=''
			where id=1 and revision=? and preview_hash=? and preview_until>? and source_digest=?`, in.Revision, in.ticket(c), time.Now().Unix(), local)
		if e := remoteAffected(result, err, remoteExpired); e != nil {
			return e
		}
		counts, err = restoreArchive(view, raw)
		return err
	})
	return counts, err
}
