import { useState } from 'react';
import { MonitorDown, X } from 'lucide-react';
import { usePWAInstall } from '../hooks/usePWAInstall';

interface PWAInstallButtonProps {
  variant?: 'sidebar' | 'card';
}

export function PWAInstallButton({ variant = 'sidebar' }: PWAInstallButtonProps) {
  const { isInstallable, isInstalled, isIOS, install } = usePWAInstall();
  const [showGuide, setShowGuide] = useState(false);

  if (isInstalled) {
    return variant === 'card' ? (
      <p className="text-xs text-[#6EE7B7]">
        Приложение уже запущено как отдельное окно.
      </p>
    ) : null;
  }

  const handleClick = async () => {
    if (isInstallable) {
      const ok = await install();
      if (!ok) return;
      return;
    }
    setShowGuide(true);
  };

  return (
    <>
      {variant === 'card' ? (
        <button
          type="button"
          onClick={() => void handleClick()}
          className="inline-flex items-center gap-2 px-4 py-2 text-xs font-semibold text-[#111317] bg-[#D4A14A] hover:bg-[#E2B361] rounded-md transition-colors whitespace-nowrap shrink-0"
        >
          <MonitorDown className="w-4 h-4" />
          <span>{isInstallable ? 'Установить как приложение' : 'Как открыть отдельно'}</span>
        </button>
      ) : (
        <button
          type="button"
          onClick={() => void handleClick()}
          className="w-full inline-flex items-center justify-center gap-2 px-3 py-2 text-xs font-medium bg-[#18202C] hover:bg-[#212B3B] border border-[#2B3749] text-[#E6E9EF] rounded-md transition-colors whitespace-nowrap shrink-0"
        >
          <MonitorDown className="w-3.5 h-3.5 text-[#D4A14A]" />
          <span>{isInstallable ? 'Установить на ПК' : 'Открыть отдельно'}</span>
        </button>
      )}

      {showGuide && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 p-4"
          onClick={() => setShowGuide(false)}
        >
          <div
            className="w-full max-w-md bg-[#131820] border border-[#2A3546] rounded-lg p-6 space-y-4 shadow-2xl"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-start justify-between gap-3">
              <div>
                <h3 className="text-base font-display font-semibold text-[#F1F5F9]">
                  Запуск в отдельном окне
                </h3>
                <p className="text-xs text-[#8C98AB] mt-0.5">
                  Работает без вкладок браузера и без интернета после установки.
                </p>
              </div>
              <button
                type="button"
                onClick={() => setShowGuide(false)}
                className="p-1 text-[#8C98AB] hover:text-[#F1F5F9] rounded"
                aria-label="Закрыть"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            {isIOS ? (
              <ol className="text-xs text-[#CBD5E1] space-y-2 list-decimal list-inside leading-relaxed">
                <li>
                  Нажмите кнопку <strong className="text-[#F1F5F9]">Поделиться</strong> в нижней панели Safari.
                </li>
                <li>
                  Выберите пункт <strong className="text-[#F1F5F9]">На экран «Домой»</strong>.
                </li>
                <li>
                  Подтвердите добавление — иконка «Аден» появится отдельно.
                </li>
              </ol>
            ) : (
              <div className="space-y-3 text-xs text-[#CBD5E1] leading-relaxed">
                <div>
                  <p className="font-semibold text-[#E6B862] mb-1">
                    Chrome / Edge / Яндекс / Brave (Windows, macOS, Linux)
                  </p>
                  <ol className="space-y-1.5 list-decimal list-inside">
                    <li>
                      Откройте приложение по прямой ссылке (вне рамки предпросмотра).
                    </li>
                    <li>
                      Нажмите иконку установки справа в адресной строке или меню браузера{' '}
                      <strong className="text-[#F1F5F9]">⋮ → Сохранить и поделиться → Установить «Хронометр Адена»</strong>.
                    </li>
                    <li>
                      Приложение появится на рабочем столе и в меню «Пуск» как отдельная программа.
                    </li>
                  </ol>
                </div>
                <p className="text-[#8C98AB] pt-2 border-t border-[#1E2633]">
                  Чтобы перенести абсолютно всё (персонажей, таймеры, шаблоны и загруженные аудиофайлы) на другой ПК или в другое окно, скачайте полную копию <strong className="text-[#E6E9EF]">.json</strong> в разделе «Данные и копия».
                </p>
              </div>
            )}

            <button
              type="button"
              onClick={() => setShowGuide(false)}
              className="w-full py-2 text-xs font-semibold text-[#111317] bg-[#D4A14A] hover:bg-[#E2B361] rounded-md transition-colors"
            >
              Понятно
            </button>
          </div>
        </div>
      )}
    </>
  );
}
