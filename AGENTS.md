# Notes for AI coding agents

This file is for AI coding agents (Claude Code, Codex, Cursor, Copilot, Gemini and others) working on Simple Invoicing for a contributor.

## Project layout

- `backend/`: FastAPI and SQLAlchemy on PostgreSQL. The entry point is `backend/app_main.py`.
- `frontend/`: React, TypeScript and Vite.
- `guide/`: the user guide (VitePress), published at https://guide.gstbill.in.

[CONTRIBUTING.md](CONTRIBUTING.md) has the full setup, and it takes precedence over this file.

## Before you open a pull request

- Check the issue for an open pull request first. If there is one, pick another issue.
- You do not need to ask to be assigned. Just open the pull request.
- Use Conventional Commits (`feat:`, `fix:`, `docs:`, `test:`, `chore:`) and a branch such as `fix/<short-description>`.
- Fill in [the pull request template](.github/PULL_REQUEST_TEMPLATE.md) and link the issue with `Closes #<number>`.
- Run the checks that apply:
  - Frontend: `cd frontend && npm test -- --run && npm run build`
  - Backend: needs PostgreSQL. See "Backend tests" in [CONTRIBUTING.md](CONTRIBUTING.md#backend-tests) for the database command, `DATABASE_URL` and `SECRET_KEY`, then run `cd backend && python -m pytest tests/ -v`.
- Frontend tests run in Node with no DOM. Test pure functions, or render with `renderToString`.
