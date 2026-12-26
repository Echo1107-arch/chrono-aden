import { useMemo, useState } from 'react';
import { GoogleAuthProvider, signInWithPopup } from 'firebase/auth';
import {
  AlertTriangle,
  Check,
  CheckCircle2,
  Cloud,
  Copy,
  ExternalLink,
  Loader2,
  LogIn,
  ShieldCheck,
} from 'lucide-react';
import { encodeDesktopPairingCode, FIREBASE_PROJECT_ID } from '../lib/cloudSync';
import { auth, googleProvider } from '../lib/firebase';

function parseValidPort(raw: string | null): number | null {
  if (!raw) return null;
  const n = Number(raw);
  if (!Number.isInteger(n) || n < 1024 || n > 65535) return null;
  return n;
}

function submitHiddenFormPost(
  actionUrl: string,
  fields: Record<string, string>,
): void {
  const form = document.createElement('form');
  form.method = 'POST';
  form.action = actionUrl;
  form.style.display = 'none';
  for (const [name, value] of Object.entries(fields)) {
    const input = document.createElement('input');
    input.type = 'hidden';
    input.name = name;
    input.value = value;
    form.appendChild(input);
  }
  document.body.appendChild(form);
  form.submit();
}

export function DesktopAuthBridge() {
  const [status, setStatus] = useState<'idle' | 'working' | 'success' | 'manual' | 'error'>('idle');
  const [errorText, setErrorText] = useState<string>('');
  const [unauthorizedDomain, setUnauthorizedDomain] = useState<boolean>(() => {
    const params = new URLSearchParams(window.location.search);
    return params.get('unauth') === '1';
  });
  const [accountLabel, setAccountLabel] = useState<string>('');
  const [fallbackCode, setFallbackCode] = useState<string>('');
  const [copied, setCopied] = useState(false);

  const bridgeInfo = useMemo(() => {
    const params = new URLSearchParams(window.location.search);
    const state = params.get('state') || '';
    const port = parseValidPort(params.get('port'));
    const project = params.get('project') || FIREBASE_PROJECT_ID;
    const isLocalHost =
      window.location.hostname === 'localhost' || window.location.hostname === '127.0.0.1';
    const callbackUrl =
      !isLocalHost && port
        ? `http://localhost:${port}/__desktop_auth_callback`
        : '/__desktop_auth_callback';
    return { state, port, project, isLocalHost, callbackUrl };
  }, []);

  const firebaseSettingsUrl = bridgeInfo.project
    ? `https://console.firebase.google.com/project/${encodeURIComponent(bridgeInfo.project)}/authentication/settings`
    : 'https://console.firebase.google.com/';

  const handleCopyFallback = async () => {
    if (!fallbackCode) return;
    try {
      await navigator.clipboard.writeText(fallbackCode);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 2500);
    } catch {
      // Ignore clipboard fallback
    }
  };

  const handleSignIn = async () => {
    if (!bridgeInfo.state) {
      setStatus('error');
      setErrorText('Не найден защитный ключ сессии. Запустите вход заново из приложения.');
      return;
    }

    setStatus('working');
    setErrorText('');
    try {
      const result = await signInWithPopup(auth, googleProvider);
      const credential = GoogleAuthProvider.credentialFromResult(result);
      const idToken = credential?.idToken || '';
      const accessToken = credential?.accessToken || '';
      if (!idToken && !accessToken) {
        throw new Error('Google не вернул токен входа. Попробуйте ещё раз.');
      }

      const portableCode = encodeDesktopPairingCode(idToken, accessToken);
      setFallbackCode(portableCode);
      setAccountLabel(result.user.displayName || result.user.email || 'Аккаунт Google');

      try {
        const response = await fetch(bridgeInfo.callbackUrl, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ state: bridgeInfo.state, idToken, accessToken }),
        });
        if (!response.ok) {
          throw new Error('callback_rejected');
        }
        setStatus('success');
      } catch {
        // If browser blocked cross-origin fetch to localhost (e.g. strict shields),
        // try direct HTML form POST to localhost, or show manual copyable code.
        if (!bridgeInfo.isLocalHost && bridgeInfo.port) {
          setStatus('manual');
          try {
            submitHiddenFormPost(bridgeInfo.callbackUrl, {
              state: bridgeInfo.state,
              idToken,
              accessToken,
            });
          } catch {
            // Keep manual pairing code visible for 1-click copy
          }
          return;
        }
        setStatus('manual');
      }
    } catch (err) {
      const raw = err instanceof Error ? err.message : String(err);
      if (raw.includes('unauthorized-domain')) {
        setUnauthorizedDomain(true);
        setErrorText(
          'Firebase блокирует вход со страницы localhost, потому что домен localhost ещё не добавлен в разрешённые домены проекта.',
        );
      } else if (raw.includes('popup-closed-by-user')) {
        setErrorText('Окно входа Google было закрыто до завершения. Нажмите кнопку ещё раз.');
      } else if (raw.includes('popup-blocked')) {
        setErrorText(
          'Браузер заблокировал всплывающее окно Google. Разрешите всплывающие окна и повторите.',
        );
      } else {
        setErrorText(raw);
      }
      setStatus('error');
    }
  };

  return (
    <div className="min-h-screen bg-[#0B0E13] text-[#E6E9EF] flex items-center justify-center p-6">
      <div className="w-full max-w-md bg-[#121721] border border-[#243044] rounded-xl p-6 shadow-2xl space-y-5">
        <div className="flex items-center gap-3">
          <div className="w-11 h-11 rounded-lg bg-[#1C2433] border border-[#D4A14A]/40 flex items-center justify-center shrink-0">
            <Cloud className="w-5 h-5 text-[#E6B862]" />
          </div>
          <div>
            <h1 className="text-lg font-display font-bold text-[#F1F5F9]">
              Хронометр Адена
            </h1>
            <p className="text-xs text-[#8C98AB]">
              Подключение настольного ПК к облачной синхронизации
            </p>
          </div>
        </div>

        {status === 'success' ? (
          <div className="bg-[#11241B] border border-[#245A3D] rounded-lg p-4 space-y-2">
            <div className="flex items-center gap-2 text-[#4ADE80] font-semibold text-sm">
              <CheckCircle2 className="w-4 h-4 shrink-0" />
              <span>Вход выполнен: {accountLabel}</span>
            </div>
            <p className="text-xs text-[#A7F3D0]/80 leading-relaxed">
              Токен передан в настольное приложение «Хронометр Адена». Эту вкладку браузера можно
              закрыть.
            </p>
          </div>
        ) : status === 'manual' && fallbackCode ? (
          <div className="space-y-3">
            <div className="bg-[#11241B] border border-[#245A3D] rounded-lg p-3.5 space-y-1.5">
              <div className="flex items-center gap-2 text-[#4ADE80] font-semibold text-sm">
                <CheckCircle2 className="w-4 h-4 shrink-0" />
                <span>Аккаунт подтверждён: {accountLabel}</span>
              </div>
              <p className="text-xs text-[#A7F3D0]/80 leading-relaxed">
                Если приложение не подхватило вход автоматически, скопируйте код ниже и вставьте
                его в «Хронометр Адена» → вкладка «Облако (ПК)» → «Войти по коду».
              </p>
            </div>
            <button
              type="button"
              onClick={() => void handleCopyFallback()}
              className="w-full inline-flex items-center justify-center gap-2 px-4 py-2.5 text-sm font-semibold text-[#111317] bg-[#D4A14A] hover:bg-[#E2B361] rounded-lg transition-colors cursor-pointer"
            >
              {copied ? (
                <>
                  <Check className="w-4 h-4" />
                  <span>Код скопирован!</span>
                </>
              ) : (
                <>
                  <Copy className="w-4 h-4" />
                  <span>Скопировать код подключения</span>
                </>
              )}
            </button>
          </div>
        ) : (
          <>
            <p className="text-sm text-[#CBD5E1] leading-relaxed">
              Нажмите кнопку ниже, чтобы войти через Google и связать этот компьютер с вашим
              облачным центром трекера.
            </p>

            {status === 'error' && errorText && (
              <div className="bg-[#2B171A] border border-[#5B252B] rounded-lg p-3 text-xs text-[#FCA5A5] leading-relaxed">
                {errorText}
              </div>
            )}

            {unauthorizedDomain && (
              <div className="bg-[#1C1810] border border-[#D4A14A]/40 rounded-lg p-3.5 space-y-2.5 text-xs text-[#E2E8F0] leading-relaxed">
                <div className="flex items-center gap-2 font-semibold text-[#E6B862]">
                  <AlertTriangle className="w-4 h-4 shrink-0" />
                  <span>Как войти за 10 секунд (2 способа):</span>
                </div>
                <div className="space-y-2 text-[#CBD5E1]">
                  <p>
                    <strong className="text-[#F1F5F9]">Способ 1 (без настройки Firebase):</strong>{' '}
                    откройте веб-версию «Хронометр Адена» в браузере → вкладка{' '}
                    <strong className="text-[#E6B862]">«Облако (ПК)»</strong> → нажмите{' '}
                    <strong className="text-[#E6B862]">«Код входа для ПК»</strong> и вставьте его в
                    программе на этом компьютере. Вход сохранится навсегда.
                  </p>
                  <p>
                    <strong className="text-[#F1F5F9]">Способ 2 (вход в 1 клик на всех ПК):</strong>{' '}
                    опубликуйте веб-приложение в AI Studio (кнопка Share/Publish) или добавьте домен{' '}
                    <code className="px-1.5 py-0.5 rounded bg-[#0B0E13] text-[#E6B862]">
                      localhost
                    </code>{' '}
                    в Firebase Console → Authentication → Settings → Authorized domains.
                  </p>
                </div>
                <a
                  href={firebaseSettingsUrl}
                  target="_blank"
                  rel="noreferrer"
                  className="inline-flex items-center gap-1.5 text-[11px] font-semibold text-[#E6B862] hover:underline"
                >
                  <span>Открыть настройки доменов Firebase</span>
                  <ExternalLink className="w-3.5 h-3.5" />
                </a>
              </div>
            )}

            <button
              type="button"
              onClick={() => void handleSignIn()}
              disabled={status === 'working'}
              className="w-full inline-flex items-center justify-center gap-2 px-4 py-2.5 text-sm font-semibold text-[#111317] bg-[#D4A14A] hover:bg-[#E2B361] disabled:opacity-60 rounded-lg transition-colors cursor-pointer"
            >
              {status === 'working' ? (
                <>
                  <Loader2 className="w-4 h-4 animate-spin" />
                  <span>Выполняется вход…</span>
                </>
              ) : (
                <>
                  <LogIn className="w-4 h-4" />
                  <span>Войти через Google</span>
                </>
              )}
            </button>

            <div className="flex items-start gap-2 text-[11px] text-[#7E8B9E] pt-1">
              <ShieldCheck className="w-4 h-4 text-[#D4A14A]/80 shrink-0 mt-0.5" />
              <span>
                Локальный мост работает только на этом компьютере (localhost) и автоматически
                закрывается сразу после авторизации.
              </span>
            </div>
          </>
        )}
      </div>
    </div>
  );
}
