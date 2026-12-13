# Contributing

Thank you for helping improve this open-source Hotel PMS.

## Development Workflow

1. Fork the repository and create a topic branch from `main`.
2. Install dependencies and start the local development environment:
   ```bash
   npm install
   cp .env.example .env
   npm run dev
   ```
3. Make focused changes following project conventions:
   - **TypeScript Strictness**: Keep strict types across `src/shared/`, `src/server/`, and `src/pages/`.
   - **Integer Cents Only**: Store and compute all currency values in integer minor units (`cents`) using helpers in `src/shared/money.ts`; accept user-friendly major currency inputs in UI forms and convert cleanly on submit.
   - **Zero Hardcoded Property Data**: Never seed fake hotel names, sample rooms, stock photography, or default legal text into runtime migrations or UI fallbacks.
   - **Strict Route Isolation**: Keep `/`, `/book`, `/loyalty`, `/legal/*`, and `/404` free of links or references to `/staff` and `/admin`.
   - **Security First**: Validate request payloads with Zod (`src/shared/validation.ts`), enforce RBAC on every privileged route, encrypt credentials via `cryptoSvc`, and never expose plaintext secrets in `GET` responses.
4. Run all automated checks before opening a Pull Request:
   ```bash
   npm run lint
   npm test
   npm run build
   ```
5. Ensure no temporary databases (`data/*.db`), `.env` files, or Playwright artifacts are staged.

## Pull Request Checklist

- [ ] Unit and integration tests cover new backend routes, schemas, and edge cases.
- [ ] UI changes preserve clean layout alignment, `tabular-nums` for numbers, and accessibility labels.
- [ ] `npm run lint`, `npm test`, and `npm run build` all pass cleanly.
- [ ] Documentation (`README.md`, `.env.example`) is updated if configuration or routes changed.

## License

By contributing, you agree that your contributions will be licensed under the [MIT License](./LICENSE).
