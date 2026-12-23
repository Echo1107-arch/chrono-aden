import { useState } from 'react';
import {
  Check,
  Clock,
  Copy,
  ExternalLink,
  Gem,
  KeyRound,
  Pencil,
  Plus,
  Trash2,
} from 'lucide-react';
import { CHRONICLE_LABELS } from '../constants';
import { getTimezoneShortLabel } from '../lib/schedule';
import type { Character, ServerProfile, TimerItem } from '../types';

interface ServersViewProps {
  servers: ServerProfile[];
  activeServerId: string;
  characters: Character[];
  timers: TimerItem[];
  onSelectServer: (serverId: string) => void;
  onAddServer: () => void;
  onEditServer: (server: ServerProfile) => void;
  onDuplicateServer: (server: ServerProfile) => void;
  onDeleteServer: (serverId: string) => void;
}

function getSafeExternalUrl(raw?: string): string | null {
  if (!raw) return null;
  try {
    const parsed = new URL(raw);
    if (parsed.protocol === 'https:' || parsed.protocol === 'http:') {
      return parsed.toString();
    }
  } catch {
    return null;
  }
  return null;
}

export function ServersView({
  servers,
  activeServerId,
  characters,
  timers,
  onSelectServer,
  onAddServer,
  onEditServer,
  onDuplicateServer,
  onDeleteServer,
}: ServersViewProps) {
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <p className="text-sm text-[#9BA6B8] max-w-2xl">
          У каждого сервера — свой список персонажей, событий, журнала, часового пояса и страницы входа в личный кабинет. Звуковые оповещения продолжают работать в фоне для всех серверов одновременно.
        </p>
        <button
          type="button"
          onClick={onAddServer}
          className="inline-flex items-center justify-center gap-1.5 px-4 py-2 text-xs font-semibold text-[#111317] bg-[#D4A14A] hover:bg-[#E2B361] rounded-md transition-colors whitespace-nowrap shrink-0"
        >
          <Plus className="w-4 h-4" />
          <span>Добавить сервер</span>
        </button>
      </div>

      <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-4">
        {servers.map((srv) => {
          const isActive = srv.id === activeServerId;
          const srvChars = characters.filter((c) => c.serverId === srv.id);
          const srvTimers = timers.filter((t) => t.serverId === srv.id);
          const activeTimers = srvTimers.filter((t) => t.status === 'active').length;
          const safeWebsite = getSafeExternalUrl(srv.websiteUrl);
          const confirming = confirmDeleteId === srv.id;

          return (
            <article
              key={srv.id}
              className={`bg-[#131820] border rounded-lg p-5 flex flex-col gap-4 transition-colors ${
                isActive ? 'border-[#D4A14A]/70' : 'border-[#232C3A]'
              }`}
            >
              <div className="flex items-start justify-between gap-3">
                <div className="flex items-start gap-3 min-w-0">
                  <span
                    className="w-3 h-3 rounded-full mt-1.5 shrink-0"
                    style={{ backgroundColor: srv.colorHex || '#D4A14A' }}
                    aria-hidden="true"
                  />
                  <div className="min-w-0">
                    <h3 className="text-base font-display font-semibold text-[#F1F5F9] truncate">
                      {srv.name}
                    </h3>
                    <p className="text-xs text-[#8C98AB] truncate">
                      {CHRONICLE_LABELS[srv.chronicle === 'essence' ? 'essence' : 'main']}
                      {srv.region ? ` · ${srv.region}` : ''}
                    </p>
                  </div>
                </div>

                {isActive && (
                  <span className="inline-flex items-center gap-1 text-[11px] font-medium text-[#E6B862] shrink-0">
                    <Check className="w-3.5 h-3.5" />
                    <span>Активен</span>
                  </span>
                )}
              </div>

              <div className="grid grid-cols-2 gap-3 py-3 border-y border-[#1E2633]">
                <div>
                  <p className="text-[11px] text-[#7E8B9E]">Персонажей</p>
                  <p className="text-lg font-mono font-semibold tabular-nums text-[#F1F5F9]">
                    {srvChars.length}
                  </p>
                </div>
                <div>
                  <p className="text-[11px] text-[#7E8B9E]">Активных таймеров</p>
                  <p className="text-lg font-mono font-semibold tabular-nums text-[#F1F5F9]">
                    {activeTimers}
                    {srvTimers.length !== activeTimers && (
                      <span className="text-xs font-normal text-[#6F7E94] ml-1">
                        / {srvTimers.length}
                      </span>
                    )}
                  </p>
                </div>
              </div>

              <div className="space-y-2 text-xs">
                <div className="flex items-start gap-2 text-[#9BA6B8] min-w-0">
                  <Gem className="w-3.5 h-3.5 text-[#5B8DEF] shrink-0 mt-0.5" />
                  <span className="truncate text-[#CBD5E1]">
                    {srv.bonusDefinitions && srv.bonusDefinitions.length > 0
                      ? `ПА + ${srv.bonusDefinitions.map((b) => b.label).join(', ')}`
                      : 'Только премиум аккаунт (ПА)'}
                  </span>
                </div>
                <div className="flex items-center gap-2 text-[#9BA6B8] min-w-0">
                  <KeyRound className="w-3.5 h-3.5 text-[#D4A14A] shrink-0" />
                  <span className="font-mono truncate text-[#CBD5E1]" title={srv.defaultLoginUrl}>
                    {srv.defaultLoginUrl}
                  </span>
                </div>
                <div className="flex items-center gap-2 text-[#9BA6B8]">
                  <Clock className="w-3.5 h-3.5 text-[#6F7E94] shrink-0" />
                  <span>Пояс сервера: </span>
                  <span className="font-mono text-[#E6E9EF]">
                    {getTimezoneShortLabel(srv.defaultTimezone)}
                  </span>
                </div>
                {safeWebsite && (
                  <a
                    href={safeWebsite}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="inline-flex items-center gap-1.5 text-[#E6B862] hover:text-[#F3CA7A] transition-colors truncate max-w-full"
                  >
                    <ExternalLink className="w-3.5 h-3.5 shrink-0" />
                    <span className="truncate">{safeWebsite}</span>
                  </a>
                )}
              </div>

              {srv.notes && (
                <p className="text-xs text-[#8C98AB] leading-relaxed">{srv.notes}</p>
              )}

              <div className="mt-auto pt-3 border-t border-[#1E2633]">
                {confirming ? (
                  <div className="space-y-2">
                    <p className="text-xs text-[#FCA5A5]">
                      Удалить сервер и его данные ({srvChars.length} перс., {srvTimers.length} тайм.)?
                    </p>
                    <div className="flex items-center gap-2">
                      <button
                        type="button"
                        onClick={() => {
                          onDeleteServer(srv.id);
                          setConfirmDeleteId(null);
                        }}
                        className="px-3 py-1.5 text-xs font-semibold bg-[#DC2626] hover:bg-[#EF4444] text-white rounded transition-colors"
                      >
                        Да, удалить
                      </button>
                      <button
                        type="button"
                        onClick={() => setConfirmDeleteId(null)}
                        className="px-3 py-1.5 text-xs text-[#9BA6B8] hover:text-[#F1F5F9]"
                      >
                        Отмена
                      </button>
                    </div>
                  </div>
                ) : (
                  <div className="flex items-center justify-between gap-2">
                    {isActive ? (
                      <span className="text-xs text-[#6F7E94]">Выбран сейчас</span>
                    ) : (
                      <button
                        type="button"
                        onClick={() => onSelectServer(srv.id)}
                        className="px-3 py-1.5 text-xs font-semibold text-[#111317] bg-[#D4A14A] hover:bg-[#E2B361] rounded-md transition-colors whitespace-nowrap shrink-0"
                      >
                        Выбрать
                      </button>
                    )}

                    <div className="flex items-center gap-1 shrink-0">
                      <button
                        type="button"
                        onClick={() => onEditServer(srv)}
                        className="p-1.5 text-[#8C98AB] hover:text-[#F1F5F9] hover:bg-[#232D3C] rounded transition-colors"
                        title="Настроить сервер"
                        aria-label="Настроить сервер"
                      >
                        <Pencil className="w-4 h-4" />
                      </button>
                      <button
                        type="button"
                        onClick={() => onDuplicateServer(srv)}
                        className="p-1.5 text-[#8C98AB] hover:text-[#E6B862] hover:bg-[#232D3C] rounded transition-colors"
                        title="Дублировать настройки сервера"
                        aria-label="Дублировать сервер"
                      >
                        <Copy className="w-4 h-4" />
                      </button>
                      <button
                        type="button"
                        disabled={servers.length <= 1}
                        onClick={() => setConfirmDeleteId(srv.id)}
                        className="p-1.5 text-[#8C98AB] hover:text-[#F87171] hover:bg-[#2A171B] rounded transition-colors disabled:opacity-30 disabled:cursor-not-allowed"
                        title={
                          servers.length <= 1
                            ? 'Нельзя удалить единственный сервер'
                            : 'Удалить сервер'
                        }
                        aria-label="Удалить сервер"
                      >
                        <Trash2 className="w-4 h-4" />
                      </button>
                    </div>
                  </div>
                )}
              </div>
            </article>
          );
        })}
      </div>
    </div>
  );
}
