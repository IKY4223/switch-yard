import type { Language } from './types';

export interface Translations {
  nav: {
    gateway: string;
    helpdesk: string;
    knowledge: string;
    widget: string;
    architecture: string;
  };
  sidebar: {
    tenant: string;
    role: string;
    roles: {
      owner: string;
      operator: string;
      viewer: string;
    };
    modeMock: string;
    modeLive: string;
    settings: string;
    themeDark: string;
    themeLight: string;
  };
  common: {
    search: string;
    all: string;
    reset: string;
    close: string;
    save: string;
    cancel: string;
    copy: string;
    copied: string;
    loading: string;
    noResults: string;
    readOnlyHint: string;
    status: {
      ok: string;
      cache_hit: string;
      fallback: string;
      error: string;
    };
    visibility: {
      public: string;
      internal: string;
      restricted: string;
    };
    priority: {
      low: string;
      normal: string;
      high: string;
      urgent: string;
    };
    ticketStatus: {
      open: string;
      pending_review: string;
      resolved: string;
    };
  };
  gateway: {
    title: string;
    subtitle: string;
    simulateFailure: string;
    simulateFailureHint: string;
    piiMasking: string;
    cache: string;
    resetBreaker: string;
    runTest: string;
    testPlaceholder: string;
    testSend: string;
    streamingLabel: string;
    kpi: {
      requests: string;
      cacheHit: string;
      p95: string;
      fallbacks: string;
      cost: string;
      piiMasked: string;
      circuit: string;
    };
    circuitStates: {
      closed: string;
      open: string;
      half_open: string;
    };
    charts: {
      latencyTitle: string;
      latencySub: string;
      costTitle: string;
      costSub: string;
    };
    table: {
      title: string;
      subtitle: string;
      trace: string;
      route: string;
      provider: string;
      status: string;
      latency: string;
      tokens: string;
      cost: string;
      pii: string;
      time: string;
      empty: string;
    };
    waterfall: {
      title: string;
      totalTime: string;
      ttft: string;
      spansTitle: string;
      piiTitle: string;
      rawPrompt: string;
      maskedPrompt: string;
      noPii: string;
      responseTitle: string;
      fallbackNote: string;
    };
    settings: {
      title: string;
      subtitle: string;
      modeLabel: string;
      primaryLabel: string;
      fallbackLabel: string;
      thresholdLabel: string;
      ttlLabel: string;
      rpmLabel: string;
      envNote: string;
      keysStatus: string;
      configured: string;
      missing: string;
    };
  };
  helpdesk: {
    title: string;
    subtitle: string;
    newTicket: string;
    queueEmpty: string;
    selectTicket: string;
    generateDraft: string;
    generating: string;
    regenerate: string;
    draftLabel: string;
    draftPlaceholder: string;
    approveSend: string;
    markOpen: string;
    citationsTitle: string;
    aiAssisted: string;
    piiNotice: string;
    newModal: {
      title: string;
      subject: string;
      customerName: string;
      customerEmail: string;
      message: string;
      priority: string;
      create: string;
    };
  };
  knowledge: {
    title: string;
    subtitle: string;
    tabs: {
      documents: string;
      evals: string;
      mcp: string;
    };
    searchTitle: string;
    searchPlaceholder: string;
    searchBtn: string;
    addDoc: string;
    roleScope: string;
    scoreLexical: string;
    scoreVector: string;
    scoreRrf: string;
    chunksLabel: string;
    docModal: {
      title: string;
      docTitle: string;
      category: string;
      visibility: string;
      content: string;
      upload: string;
    };
    evals: {
      runBtn: string;
      running: string;
      precision: string;
      citationAcc: string;
      faithfulness: string;
      piiLeaks: string;
      caseQuestion: string;
      caseCategory: string;
      caseResult: string;
      caseLatency: string;
      passed: string;
      failed: string;
    };
    mcp: {
      title: string;
      subtitle: string;
      toolsList: string;
      paramsLabel: string;
      invokeBtn: string;
      responseLabel: string;
      endpointHint: string;
    };
  };
  widget: {
    title: string;
    subtitle: string;
    previewLabel: string;
    embedTitle: string;
    embedDesc: string;
    placeholder: string;
    send: string;
    escalate: string;
    escalatedNotice: string;
    piiHint: string;
    sourcesLabel: string;
  };
  architecture: {
    title: string;
    subtitle: string;
    controlPlane: string;
    dataPlane: string;
    frontendLayer: string;
    storageLayer: string;
    rlsTitle: string;
    deployTitle: string;
  };
}

export const translations: Record<Language, Translations> = {
  ru: {
    nav: {
      gateway: 'AI Gateway',
      helpdesk: 'Тикеты',
      knowledge: 'База знаний',
      widget: 'Чат-виджет',
      architecture: 'Архитектура',
    },
    sidebar: {
      tenant: 'Тенант',
      role: 'Роль',
      roles: {
        owner: 'Владелец',
        operator: 'Оператор',
        viewer: 'Чтение',
      },
      modeMock: 'Mock-режим',
      modeLive: 'Live API',
      settings: 'Параметры шлюза',
      themeDark: 'Тёмная',
      themeLight: 'Светлая',
    },
    common: {
      search: 'Поиск',
      all: 'Все',
      reset: 'Сбросить',
      close: 'Закрыть',
      save: 'Сохранить',
      cancel: 'Отмена',
      copy: 'Копировать',
      copied: 'Скопировано',
      loading: 'Загрузка…',
      noResults: 'Записи не найдены',
      readOnlyHint: 'Режим наблюдателя — изменение данных отключено',
      status: {
        ok: 'OK',
        cache_hit: 'Cache Hit',
        fallback: 'Fallback',
        error: 'Error',
      },
      visibility: {
        public: 'Публичный',
        internal: 'Внутренний',
        restricted: 'Ограниченный',
      },
      priority: {
        low: 'Низкий',
        normal: 'Обычный',
        high: 'Высокий',
        urgent: 'Срочный',
      },
      ticketStatus: {
        open: 'Открыт',
        pending_review: 'На проверке',
        resolved: 'Решён',
      },
    },
    gateway: {
      title: 'AI Gateway',
      subtitle: 'Стриминг SSE, кэширование, маскирование PII и автоматический fallback между провайдерами.',
      simulateFailure: 'Имитация сбоя Primary',
      simulateFailureHint: 'Принудительно вернуть 503 от основного провайдера, чтобы проверить Circuit Breaker и переход на резерв.',
      piiMasking: 'Маскирование PII',
      cache: 'Кэш запросов',
      resetBreaker: 'Сбросить Breaker',
      runTest: 'Живой тест шлюза',
      testPlaceholder: 'Введите запрос (например, с email, телефоном +998901234567 или картой) для проверки PII, кэша и fallback…',
      testSend: 'Запустить стрим',
      streamingLabel: 'Потоковый ответ',
      kpi: {
        requests: 'Запросы',
        cacheHit: 'Cache Hit',
        p95: 'Задержка P95',
        fallbacks: 'Fallback',
        cost: 'Расходы',
        piiMasked: 'PII скрыто',
        circuit: 'Circuit Breaker',
      },
      circuitStates: {
        closed: 'Закрыт (норма)',
        open: 'Открыт (резерв)',
        half_open: 'Полуоткрыт',
      },
      charts: {
        latencyTitle: 'Задержки P50 / P95',
        latencySub: 'Время ответа по окнам (мс)',
        costTitle: 'Расходы и кэш',
        costSub: 'USD и доля повторных попаданий',
      },
      table: {
        title: 'Лог запросов шлюза',
        subtitle: 'Нажмите на строку, чтобы открыть Waterfall-инспектор и сравнение PII.',
        trace: 'Trace ID',
        route: 'Маршрут',
        provider: 'Провайдер',
        status: 'Статус',
        latency: 'Время',
        tokens: 'Токены',
        cost: 'Цена',
        pii: 'PII',
        time: 'Когда',
        empty: 'По текущему фильтру логов нет.',
      },
      waterfall: {
        title: 'Waterfall-инспектор',
        totalTime: 'Всего',
        ttft: 'TTFT',
        spansTitle: 'Этапы обработки',
        piiTitle: 'Контроль PII перед отправкой в LLM',
        rawPrompt: 'Исходный запрос (внутренний лог)',
        maskedPrompt: 'Отправлено провайдеру',
        noPii: 'Чувствительные данные не обнаружены.',
        responseTitle: 'Фрагмент ответа',
        fallbackNote: 'Переключено с основного провайдера',
      },
      settings: {
        title: 'Параметры AI Gateway',
        subtitle: 'Конфигурация провайдеров, Circuit Breaker и лимитов тенанта.',
        modeLabel: 'Режим выполнения',
        primaryLabel: 'Основной провайдер',
        fallbackLabel: 'Резервный провайдер',
        thresholdLabel: 'Порог сбоев Breaker',
        ttlLabel: 'TTL кэша (сек)',
        rpmLabel: 'Лимит запросов (RPM)',
        envNote: 'Ключи провайдеров задаются только через переменные окружения сервера (GROQ_API_KEY, OPENROUTER_API_KEY). В браузере ключи не хранятся.',
        keysStatus: 'Серверные ключи',
        configured: 'Задан',
        missing: 'Не задан (mock)',
      },
    },
    helpdesk: {
      title: 'Рабочее место оператора',
      subtitle: 'Human-in-the-loop: ассистент готовит черновик по базе знаний, оператор проверяет и отправляет.',
      newTicket: 'Новый тикет',
      queueEmpty: 'Тикетов по этому фильтру нет.',
      selectTicket: 'Выберите тикет слева',
      generateDraft: 'Сгенерировать черновик',
      generating: 'Поток…',
      regenerate: 'Пересоздать',
      draftLabel: 'Черновик ответа (редактируемый)',
      draftPlaceholder: 'Сгенерируйте черновик через RAG + AI Gateway или напишите ответ вручную…',
      approveSend: 'Одобрить и отправить',
      markOpen: 'Вернуть в работу',
      citationsTitle: 'Источники из базы знаний',
      aiAssisted: 'Черновик ИИ',
      piiNotice: 'маскировано PII',
      newModal: {
        title: 'Создать тикет',
        subject: 'Тема',
        customerName: 'Имя клиента',
        customerEmail: 'Email клиента',
        message: 'Сообщение',
        priority: 'Приоритет',
        create: 'Создать',
      },
    },
    knowledge: {
      title: 'База знаний, Evals и MCP',
      subtitle: 'Гибридный поиск (pgvector + tsvector, RRF), изоляция по ролям тенанта, регрессионная оценка и вызов MCP-инструментов.',
      tabs: {
        documents: 'Документы и поиск',
        evals: 'Evals',
        mcp: 'MCP-сервер',
      },
      searchTitle: 'Проверка гибридного поиска',
      searchPlaceholder: 'Запрос по базе знаний на русском или английском…',
      searchBtn: 'Искать',
      addDoc: 'Добавить документ',
      roleScope: 'Видимость для роли',
      scoreLexical: 'Lexical',
      scoreVector: 'Vector',
      scoreRrf: 'RRF',
      chunksLabel: 'фрагм.',
      docModal: {
        title: 'Загрузить документ в очередь',
        docTitle: 'Заголовок',
        category: 'Категория',
        visibility: 'Доступ',
        content: 'Markdown (разделы ## станут отдельными чанками)',
        upload: 'Поставить в очередь',
      },
      evals: {
        runBtn: 'Запустить оценку',
        running: 'Выполняется…',
        precision: 'Precision@3',
        citationAcc: 'Точность цитат',
        faithfulness: 'Достоверность',
        piiLeaks: 'Утечки PII',
        caseQuestion: 'Вопрос',
        caseCategory: 'Категория',
        caseResult: 'Результат',
        caseLatency: 'Время',
        passed: 'Пройден',
        failed: 'Сбой',
      },
      mcp: {
        title: 'MCP JSON-RPC инспектор',
        subtitle: 'Инструменты Go Data Plane с автоматической привязкой к tenant_id.',
        toolsList: 'Доступные инструменты',
        paramsLabel: 'Аргументы JSON',
        invokeBtn: 'Вызвать инструмент',
        responseLabel: 'Ответ JSON-RPC 2.0',
        endpointHint: 'POST /api/mcp/call · изоляция RLS',
      },
    },
    widget: {
      title: 'Публичный чат-виджет',
      subtitle: 'Предпросмотр встраиваемого виджета для активного тенанта с доступом только к публичной базе знаний.',
      previewLabel: 'Интерактивный предпросмотр',
      embedTitle: 'Код встраивания',
      embedDesc: 'Подключается одной строкой на сайт клиента. Доступ ограничен публичными документами тенанта.',
      placeholder: 'Задайте вопрос клиенту…',
      send: 'Отправить',
      escalate: 'Передать оператору',
      escalatedNotice: 'Обращение передано в Helpdesk как тикет',
      piiHint: 'Email, телефоны и номера карт автоматически маскируются до вызова LLM.',
      sourcesLabel: 'Источники',
    },
    architecture: {
      title: 'Архитектура Switchyard',
      subtitle: 'Разделение ролей между PHP (Control Plane), Go (Data Plane), React/Next.js и PostgreSQL с RLS.',
      controlPlane: 'Control Plane — PHP (Laravel)',
      dataPlane: 'Data Plane — Go',
      frontendLayer: 'Frontend — React / Next.js / TypeScript',
      storageLayer: 'Хранение — PostgreSQL (pgvector + tsvector + RLS) & Redis',
      rlsTitle: 'Изоляция тенантов и разделение схем БД',
      deployTitle: 'Локальная разработка и деплой',
    },
  },
  en: {
    nav: {
      gateway: 'AI Gateway',
      helpdesk: 'Helpdesk',
      knowledge: 'Knowledge Base',
      widget: 'Chat Widget',
      architecture: 'Architecture',
    },
    sidebar: {
      tenant: 'Tenant',
      role: 'Role',
      roles: {
        owner: 'Owner',
        operator: 'Operator',
        viewer: 'Viewer',
      },
      modeMock: 'Mock mode',
      modeLive: 'Live API',
      settings: 'Gateway settings',
      themeDark: 'Dark',
      themeLight: 'Light',
    },
    common: {
      search: 'Search',
      all: 'All',
      reset: 'Reset',
      close: 'Close',
      save: 'Save',
      cancel: 'Cancel',
      copy: 'Copy',
      copied: 'Copied',
      loading: 'Loading…',
      noResults: 'No matching records',
      readOnlyHint: 'Viewer role — write actions are disabled',
      status: {
        ok: 'OK',
        cache_hit: 'Cache Hit',
        fallback: 'Fallback',
        error: 'Error',
      },
      visibility: {
        public: 'Public',
        internal: 'Internal',
        restricted: 'Restricted',
      },
      priority: {
        low: 'Low',
        normal: 'Normal',
        high: 'High',
        urgent: 'Urgent',
      },
      ticketStatus: {
        open: 'Open',
        pending_review: 'In Review',
        resolved: 'Resolved',
      },
    },
    gateway: {
      title: 'AI Gateway',
      subtitle: 'SSE streaming, tenant-scoped caching, PII masking, and automatic failover across LLM providers.',
      simulateFailure: 'Simulate Primary Failure',
      simulateFailureHint: 'Force a 503 error from the primary provider to observe Circuit Breaker failover in real time.',
      piiMasking: 'PII Masking',
      cache: 'Request Cache',
      resetBreaker: 'Reset Breaker',
      runTest: 'Live gateway probe',
      testPlaceholder: 'Type a prompt (try adding an email, phone +998901234567, or card) to inspect PII, cache, and fallback…',
      testSend: 'Run stream',
      streamingLabel: 'Streaming response',
      kpi: {
        requests: 'Requests',
        cacheHit: 'Cache Hit',
        p95: 'P95 Latency',
        fallbacks: 'Fallbacks',
        cost: 'Spend',
        piiMasked: 'PII Redacted',
        circuit: 'Circuit Breaker',
      },
      circuitStates: {
        closed: 'Closed (healthy)',
        open: 'Open (failover)',
        half_open: 'Half-open',
      },
      charts: {
        latencyTitle: 'Latency P50 / P95',
        latencySub: 'Response time buckets (ms)',
        costTitle: 'Spend & Cache Hits',
        costSub: 'USD spend and cache hit counts',
      },
      table: {
        title: 'Gateway request logs',
        subtitle: 'Select any row to open the Waterfall inspector and redacted PII diff.',
        trace: 'Trace ID',
        route: 'Route',
        provider: 'Provider',
        status: 'Status',
        latency: 'Latency',
        tokens: 'Tokens',
        cost: 'Cost',
        pii: 'PII',
        time: 'Time',
        empty: 'No gateway logs match the current filter.',
      },
      waterfall: {
        title: 'Waterfall Inspector',
        totalTime: 'Total',
        ttft: 'TTFT',
        spansTitle: 'Execution spans',
        piiTitle: 'PII check before LLM dispatch',
        rawPrompt: 'Raw prompt (internal audit)',
        maskedPrompt: 'Dispatched to provider',
        noPii: 'No sensitive entities detected.',
        responseTitle: 'Response excerpt',
        fallbackNote: 'Failed over from primary provider',
      },
      settings: {
        title: 'AI Gateway Settings',
        subtitle: 'Provider priority, Circuit Breaker threshold, and tenant rate limits.',
        modeLabel: 'Execution mode',
        primaryLabel: 'Primary provider',
        fallbackLabel: 'Fallback provider',
        thresholdLabel: 'Breaker failure threshold',
        ttlLabel: 'Cache TTL (sec)',
        rpmLabel: 'Rate limit (RPM)',
        envNote: 'Provider API keys are configured exclusively via server environment variables (GROQ_API_KEY, OPENROUTER_API_KEY). Keys are never stored in the browser.',
        keysStatus: 'Server keys',
        configured: 'Configured',
        missing: 'Not set (mock)',
      },
    },
    helpdesk: {
      title: 'Operator Workspace',
      subtitle: 'Human-in-the-loop: draft responses from the tenant knowledge base, review, edit, and approve.',
      newTicket: 'New ticket',
      queueEmpty: 'No tickets match this filter.',
      selectTicket: 'Select a ticket from the queue',
      generateDraft: 'Generate draft',
      generating: 'Streaming…',
      regenerate: 'Regenerate',
      draftLabel: 'Reply draft (editable)',
      draftPlaceholder: 'Generate a grounded draft via RAG + AI Gateway or write a reply manually…',
      approveSend: 'Approve & send',
      markOpen: 'Reopen',
      citationsTitle: 'Knowledge base citations',
      aiAssisted: 'AI Draft',
      piiNotice: 'PII redacted',
      newModal: {
        title: 'Create ticket',
        subject: 'Subject',
        customerName: 'Customer name',
        customerEmail: 'Customer email',
        message: 'Message',
        priority: 'Priority',
        create: 'Create',
      },
    },
    knowledge: {
      title: 'Knowledge Base, Evals & MCP',
      subtitle: 'Hybrid retrieval (pgvector + tsvector, RRF), role-based tenant isolation, eval runner, and MCP tool execution.',
      tabs: {
        documents: 'Documents & Search',
        evals: 'Evals',
        mcp: 'MCP Server',
      },
      searchTitle: 'Hybrid retrieval debugger',
      searchPlaceholder: 'Search tenant knowledge base in English or Russian…',
      searchBtn: 'Search',
      addDoc: 'Add document',
      roleScope: 'Role visibility',
      scoreLexical: 'Lexical',
      scoreVector: 'Vector',
      scoreRrf: 'RRF',
      chunksLabel: 'chunks',
      docModal: {
        title: 'Queue document ingestion',
        docTitle: 'Title',
        category: 'Category',
        visibility: 'Visibility',
        content: 'Markdown (## headings split into indexed chunks)',
        upload: 'Enqueue document',
      },
      evals: {
        runBtn: 'Run evaluation',
        running: 'Running…',
        precision: 'Precision@3',
        citationAcc: 'Citation accuracy',
        faithfulness: 'Faithfulness',
        piiLeaks: 'PII leaks',
        caseQuestion: 'Question',
        caseCategory: 'Category',
        caseResult: 'Result',
        caseLatency: 'Latency',
        passed: 'Passed',
        failed: 'Failed',
      },
      mcp: {
        title: 'MCP JSON-RPC Inspector',
        subtitle: 'Go Data Plane tools scoped automatically to the active tenant_id.',
        toolsList: 'Registered tools',
        paramsLabel: 'JSON arguments',
        invokeBtn: 'Invoke tool',
        responseLabel: 'JSON-RPC 2.0 response',
        endpointHint: 'POST /api/mcp/call · RLS isolated',
      },
    },
    widget: {
      title: 'Public Chat Widget',
      subtitle: 'Interactive embed preview scoped strictly to the active tenant public knowledge base.',
      previewLabel: 'Interactive preview',
      embedTitle: 'Embed snippet',
      embedDesc: 'Drop a single script tag on any customer site. Access is limited to public tenant documents.',
      placeholder: 'Ask a customer question…',
      send: 'Send',
      escalate: 'Escalate to operator',
      escalatedNotice: 'Escalated to Helpdesk as ticket',
      piiHint: 'Emails, phone numbers, and cards are redacted before leaving the gateway.',
      sourcesLabel: 'Sources',
    },
    architecture: {
      title: 'Switchyard Architecture',
      subtitle: 'Clear separation between PHP (Control Plane), Go (Data Plane), React/Next.js, and PostgreSQL with RLS.',
      controlPlane: 'Control Plane — PHP (Laravel)',
      dataPlane: 'Data Plane — Go',
      frontendLayer: 'Frontend — React / Next.js / TypeScript',
      storageLayer: 'Storage — PostgreSQL (pgvector + tsvector + RLS) & Redis',
      rlsTitle: 'Tenant isolation & schema separation',
      deployTitle: 'Local workflow & deployment',
    },
  },
};
