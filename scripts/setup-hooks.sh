#!/bin/sh
# Point git at the tracked hooks in .githooks (per-repo config, shared by worktrees).
git config core.hooksPath .githooks
