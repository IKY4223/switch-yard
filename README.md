# Switchyard

Единый full-stack проект, объединяющий три направления в одном интерфейсе:

1. **Multi-tenant Helpdesk (Human-in-the-loop)** — очередь тикетов по тенантам, потоковая генерация черновиков через SSE с цитатами из базы знаний, ручное редактирование и одобрение оператором.
2. **Корпоративная база знаний (RAG), Evals и MCP** — гибридный поиск (лексический `tsvector`-подход + векторный косинус с RRF), изоляция по `tenant_id` и ролям (`owner` / `operator` / `viewer`), загрузка документов с симуляцией очереди индексации, регрессионная оценка (Evals) и JSON-RPC инспектор MCP-инструментов.
3. **AI Gateway** — прокси-слой с SSE-стримингом, кэшем, Token Bucket лимитами, маскированием PII (email, телефоны, карты с проверкой Луна, API-ключи, ИНН/ПИНФЛ), Circuit Breaker с автоматическим fallback (`groq` → `openrouter`), графиками задержек/расходов и Waterfall-инспектором каждого запроса.

## Режимы работы LLM

- **Mock-режим (по умолчанию):** полностью офлайн, без платных ключей, поддерживает потоковый SSE-ответ, кэш, маскирование PII и имитацию сбоя основного провайдера для демонстрации fallback.
- **Live API (опционально):** поддерживает OpenAI-совместимые бесплатные тарифы **Groq** и **OpenRouter**. Ключи задаются только на сервере через переменные окружения (в браузере не хранятся):

```env
GROQ_API_KEY=""
GROQ_MODEL="llama-3.3-70b-versatile"
OPENROUTER_API_KEY=""
OPENROUTER_MODEL="meta-llama/llama-3.3-70b-instruct:free"
GATEWAY_MODE="mock"
```

## Стек текущей сборки

- **Frontend:** React 19, TypeScript, Tailwind CSS v4, Framer Motion, Recharts, Lucide Icons (`Inter` + `JetBrains Mono`, `tabular-nums`, темы Dark Obsidian / Crisp Light, языки RU / EN)
- **Backend:** Node.js + Express (`server.ts`) с SSE-стримингом и изоляцией состояния по `tenant_id`
- **Тесты:** `node:test` + `tsx` (`src/lib/core.test.ts`)

## Локальный запуск и команды

```bash
npm install
npm run dev        # Express + Vite на http://localhost:3000
npm run lint       # Проверка типов (tsc --noEmit)
npm run build      # Сборка фронтенда в dist/
npx --yes tsx --test src/lib/core.test.ts   # Модульные тесты PII, RAG, Circuit Breaker и Waterfall
```

## Архитектурное разделение для продакшена

В разделе **Архитектура** внутри приложения приведены SQL-политики RLS для PostgreSQL (`pgvector + tsvector`), разделение схем `control` (PHP / Laravel) и `gateway` (Go), а также матрица бесплатного деплоя (Vercel, Neon, Render/Koyeb, Upstash Redis).
