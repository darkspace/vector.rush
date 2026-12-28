# Makefile for vector.rush (TypeScript / WebGL port)

PORT ?= 8000

SHARED_TS := $(wildcard src/shared/*.ts)
CLIENT_TS := $(wildcard src/client/*.ts)
SERVER_TS := $(wildcard src/server/*.ts)
SIM_TS := $(wildcard src/sim/*.ts)
LOCAL_TS := $(wildcard src/local/*.ts)
ASSET_FILES := $(shell find assets src/index.html -type f 2>/dev/null)

SRCS := $(SHARED_TS) $(CLIENT_TS) $(SERVER_TS) $(SIM_TS) $(LOCAL_TS) $(ASSET_FILES)
CLIENT_BUNDLE := public/index.html
SERVER_BUNDLE := dist/server/server.js

.PHONY: all build run standalone run-standalone clean

all: build

build: $(CLIENT_BUNDLE) $(SERVER_BUNDLE)

$(CLIENT_BUNDLE) $(SERVER_BUNDLE): $(SRCS) tsconfig.json tsconfig.client.json tsconfig.server.json tsconfig.sim.json vite.config.ts
	npm run build

run: build
	@echo "Starting vector.rush Multiplayer Server at http://localhost:$(PORT)"
	PORT=$(PORT) node dist/server/server.js

standalone:
	npm run build:standalone

run-standalone: standalone
	npm run preview:standalone -- --port $(PORT)

clean:
	rm -rf dist public public-standalone
