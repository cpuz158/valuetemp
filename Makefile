.PHONY: setup verify-seeds backfill sync serve start-bg stop-bg test admin-link rotate-admin-token install-scheduler uninstall-scheduler

PYTHON := .venv/bin/python

setup:
	uv venv --python 3.12 .venv
	uv pip install --python $(PYTHON) -r backend/requirements.txt

verify-seeds:
	$(PYTHON) -m backend.cli verify-seeds

backfill:
	$(PYTHON) -m backend.cli backfill --start 2016-01-01

sync:
	$(PYTHON) -m backend.cli sync --market all

status:
	$(PYTHON) -m backend.cli status

test:
	$(PYTHON) -m pytest -v

admin-link:
	$(PYTHON) -m backend.cli admin-link

rotate-admin-token:
	$(PYTHON) -m backend.cli rotate-admin-token

serve:
	$(PYTHON) -m uvicorn backend.app.main:app --host 127.0.0.1 --port 8000

start-bg:
	mkdir -p logs
	nohup $(PYTHON) -m uvicorn backend.app.main:app --host 127.0.0.1 --port 8000 </dev/null >logs/server.log 2>&1 & echo $$! > logs/server.pid

stop-bg:
	if [ -f logs/server.pid ]; then kill $$(cat logs/server.pid) 2>/dev/null || true; rm -f logs/server.pid; fi

install-scheduler:
	bash scripts/install_scheduler.sh

uninstall-scheduler:
	bash scripts/uninstall_scheduler.sh
