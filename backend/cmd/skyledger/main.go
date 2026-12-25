package main

import (
	"context"
	"encoding/json"
	"fmt"
	"os"
)

func main() {
	app := &App{
		Stdin:  os.Stdin,
		Stdout: os.Stdout,
		Stderr: os.Stderr,
		Getenv: os.Getenv,
	}
	if err := app.Run(context.Background(), os.Args[1:]); err != nil {
		msg, _ := json.Marshal(map[string]string{"error": err.Error()})
		fmt.Fprintf(os.Stderr, "%s\n", msg)
		os.Exit(1)
	}
}
