package main

import (
	"log"
	"time"

	"github.com/egoist/mygo"
)

// LedgerEvent is the unified host-to-frontend broadcast payload for "ledger:event".
type LedgerEvent struct {
	Type      string `json:"type"`
	Source    string `json:"source,omitempty"`
	Timestamp string `json:"timestamp"`
}

const (
	ledgerEventSuspend = "suspend"
	ledgerEventResume  = "resume"
)

var ledgerEvent = mygo.NewEvent[LedgerEvent]("ledger:event")

func newLedgerEvent(eventType, source string) LedgerEvent {
	return LedgerEvent{
		Type:      eventType,
		Source:    source,
		Timestamp: time.Now().UTC().Format(time.RFC3339),
	}
}

func broadcastLedgerEvent(evt LedgerEvent) {
	if err := ledgerEvent.Broadcast(evt); err != nil {
		log.Printf("ledger:event (%s): %v", evt.Type, err)
	}
}

// registerLifecycleHooks wires MyGo Power suspend/resume hooks to the unified
// "ledger:event" broadcast channel. Call only after App startup (never in init()).
func registerLifecycleHooks(emit func(LedgerEvent)) func() {
	if emit == nil {
		emit = broadcastLedgerEvent
	}
	offSuspend := mygo.Power.OnSuspend(func() {
		emit(newLedgerEvent(ledgerEventSuspend, "power"))
	})
	offResume := mygo.Power.OnResume(func() {
		emit(newLedgerEvent(ledgerEventResume, "power"))
	})
	return func() {
		offSuspend()
		offResume()
	}
}
