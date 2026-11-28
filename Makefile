.PHONY: help build lint test check

help:
	@grep -E '^[a-zA-Z_-]+:.*?## .*$$' $(MAKEFILE_LIST) | awk 'BEGIN {FS = ":.*?## "}; {printf "  %-14s %s\n", $$1, $$2}'

build: ## Bundle browser runtime into dist/
	bun run scripts/build-runtime.ts

lint: ## Run TypeScript typecheck
	bunx tsc --noEmit

test: build ## Run test suite
	bun test

check: lint test ## Run all verification checks
