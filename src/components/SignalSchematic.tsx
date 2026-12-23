import React from 'react';
import { motion } from 'framer-motion';
import type { CircuitState, GatewayConfig, Language } from '../lib/types';

interface SignalSchematicProps {
  config: GatewayConfig;
  circuitState: CircuitState;
  streaming: boolean;
  activeFallback: boolean;
  language: Language;
}

export function SignalSchematic({
  config,
  circuitState,
  streaming,
  activeFallback,
  language,
}: SignalSchematicProps) {
  const isFallbackPath = config.simulateFailure || circuitState === 'open' || activeFallback;
  const isRu = language === 'ru';

  const primaryStroke = isFallbackPath
    ? 'stroke-rose-500/45 dark:stroke-rose-400/40'
    : 'stroke-emerald-600 dark:stroke-emerald-400';

  const fallbackStroke = isFallbackPath
    ? 'stroke-copper-600 dark:stroke-copper-400'
    : 'stroke-neutral-400/50 dark:stroke-neutral-600/60';

  return (
    <div className="border border-paper-300 bg-paper-200/45 px-4 py-3.5 dark:border-obsidian-700/90 dark:bg-obsidian-900">
      <div className="mb-2.5 flex flex-wrap items-center justify-between gap-2 text-[13px] font-mono">
        <span className="text-neutral-700 dark:text-neutral-300 font-medium">
          {isRu ? 'Тракт маршрутизации сигнала' : 'Signal Dispatch Track'}
        </span>
        <span className={isFallbackPath ? 'text-copper-700 dark:text-copper-400 font-medium' : 'text-emerald-700 dark:text-emerald-400 font-medium'}>
          {isFallbackPath
            ? isRu
              ? `Стрелка: резерв (${config.fallbackProvider})`
              : `Diverted: ${config.fallbackProvider}`
            : isRu
            ? `Стрелка: основной (${config.primaryProvider})`
            : `Nominal: ${config.primaryProvider}`}
        </span>
      </div>

      <svg
        viewBox="0 0 680 116"
        className="w-full h-auto overflow-visible"
        role="img"
        aria-label={
          isRu
            ? 'Схема маршрутизации шлюза от клиента до потокового ответа'
            : 'Gateway signal routing schematic from ingress to SSE stream'
        }
      >
        {/* Static track rails */}
        <line
          x1="28"
          y1="38"
          x2="348"
          y2="38"
          className="stroke-neutral-400 dark:stroke-neutral-600"
          strokeWidth="1.5"
        />

        {/* Upper primary track */}
        <line
          x1="348"
          y1="38"
          x2="646"
          y2="38"
          className={primaryStroke}
          strokeWidth={isFallbackPath ? '1.25' : '2'}
          strokeDasharray={isFallbackPath ? '4 4' : undefined}
        />

        {/* Lower diverging fallback switch track */}
        <path
          d="M 348 38 L 386 84 L 542 84 L 580 38"
          fill="none"
          className={fallbackStroke}
          strokeWidth={isFallbackPath ? '2' : '1.25'}
          strokeDasharray={isFallbackPath ? undefined : '4 4'}
        />

        {/* Animated signal pulse marker when actively streaming */}
        {streaming && (
          <motion.circle
            r="3.5"
            fill={isFallbackPath ? '#e54e16' : '#10b981'}
            initial={{ cx: 28, cy: 38 }}
            animate={
              isFallbackPath
                ? { cx: [28, 348, 386, 542, 580, 646], cy: [38, 38, 84, 84, 38, 38] }
                : { cx: [28, 646], cy: [38, 38] }
            }
            transition={{ duration: 1.4, repeat: Infinity, ease: 'linear' }}
          />
        )}

        {/* Stage 1: Ingress */}
        <g transform="translate(16, 22)">
          <rect
            width="64"
            height="32"
            rx="2"
            className="fill-white stroke-neutral-400 dark:fill-obsidian-950 dark:stroke-obsidian-700"
            strokeWidth="1.25"
          />
          <text
            x="32"
            y="20"
            textAnchor="middle"
            className="fill-neutral-900 dark:fill-neutral-100 font-mono text-[11px] font-medium"
          >
            Ingress
          </text>
        </g>

        {/* Stage 2: PII Filter */}
        <g transform="translate(106, 22)">
          <rect
            width="84"
            height="32"
            rx="2"
            className={
              config.piiMaskingEnabled
                ? 'fill-white stroke-emerald-600 dark:fill-obsidian-950 dark:stroke-emerald-500'
                : 'fill-paper-200 stroke-neutral-400 dark:fill-obsidian-900 dark:stroke-obsidian-700'
            }
            strokeWidth="1.25"
          />
          <text
            x="42"
            y="20"
            textAnchor="middle"
            className={`font-mono text-[11px] font-medium ${
              config.piiMaskingEnabled
                ? 'fill-emerald-800 dark:fill-emerald-300'
                : 'fill-neutral-500 dark:fill-neutral-400'
            }`}
          >
            PII {config.piiMaskingEnabled ? 'ON' : 'OFF'}
          </text>
        </g>

        {/* Stage 3: Cache */}
        <g transform="translate(216, 22)">
          <rect
            width="88"
            height="32"
            rx="2"
            className={
              config.cacheEnabled
                ? 'fill-white stroke-sky-600 dark:fill-obsidian-950 dark:stroke-sky-500'
                : 'fill-paper-200 stroke-neutral-400 dark:fill-obsidian-900 dark:stroke-obsidian-700'
            }
            strokeWidth="1.25"
          />
          <text
            x="44"
            y="20"
            textAnchor="middle"
            className={`font-mono text-[11px] font-medium ${
              config.cacheEnabled
                ? 'fill-sky-800 dark:fill-sky-300'
                : 'fill-neutral-500 dark:fill-neutral-400'
            }`}
          >
            Cache {config.cacheEnabled ? `${config.cacheTtlSec}s` : 'OFF'}
          </text>
        </g>

        {/* Mechanical Junction Node J1 */}
        <circle
          cx="348"
          cy="38"
          r="5"
          className={
            isFallbackPath
              ? 'fill-copper-500 stroke-white dark:stroke-obsidian-950'
              : 'fill-emerald-600 stroke-white dark:stroke-obsidian-950'
          }
          strokeWidth="1.5"
        />

        {/* Upper Node: Primary Provider */}
        <g transform="translate(402, 22)">
          <rect
            width="126"
            height="32"
            rx="2"
            className={
              isFallbackPath
                ? 'fill-paper-100 stroke-rose-400/70 dark:fill-obsidian-900 dark:stroke-rose-500/45'
                : 'fill-white stroke-emerald-600 dark:fill-obsidian-950 dark:stroke-emerald-500'
            }
            strokeWidth="1.25"
          />
          <text
            x="63"
            y="20"
            textAnchor="middle"
            className={`font-mono text-[11px] font-semibold ${
              isFallbackPath
                ? 'fill-rose-700 dark:fill-rose-400'
                : 'fill-neutral-950 dark:fill-neutral-100'
            }`}
          >
            {config.primaryProvider} {isFallbackPath ? '503' : '200'}
          </text>
        </g>

        {/* Lower Node: Fallback Provider */}
        <g transform="translate(402, 68)">
          <rect
            width="126"
            height="32"
            rx="2"
            className={
              isFallbackPath
                ? 'fill-white stroke-copper-600 dark:fill-obsidian-950 dark:stroke-copper-400'
                : 'fill-paper-100 stroke-neutral-400/70 dark:fill-obsidian-900 dark:stroke-obsidian-700'
            }
            strokeWidth="1.25"
          />
          <text
            x="63"
            y="88"
            transform="translate(0, -68)"
            textAnchor="middle"
            className={`font-mono text-[11px] font-semibold ${
              isFallbackPath
                ? 'fill-copper-700 dark:fill-copper-300'
                : 'fill-neutral-500 dark:fill-neutral-400'
            }`}
          >
            {isFallbackPath ? `${config.fallbackProvider} 200` : config.fallbackProvider}
          </text>
        </g>

        {/* Stage 5: SSE Stream Out */}
        <g transform="translate(592, 22)">
          <rect
            width="72"
            height="32"
            rx="2"
            className="fill-neutral-900 stroke-neutral-900 dark:fill-paper-100 dark:stroke-paper-100"
            strokeWidth="1.25"
          />
          <text
            x="36"
            y="20"
            textAnchor="middle"
            className="fill-white dark:fill-neutral-950 font-mono text-[11px] font-semibold"
          >
            SSE Out
          </text>
        </g>
      </svg>
    </div>
  );
}
