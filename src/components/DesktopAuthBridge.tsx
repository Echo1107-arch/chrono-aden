import { useState } from 'react';
import { GoogleAuthProvider, signInWithPopup } from 'firebase/auth';
import { CheckCircle2, Cloud, Loader2, LogIn, ShieldCheck } from 'lucide-react';
import { auth, googleProvider } from '../lib/firebase';

export function DesktopAuthBridge() {
  const [status, setStatus] = useState<'idle' | 'working' | 'success' | 'error'>('idle');
  const [errorText, setErrorText] = useState<string>('');
  const [accountLabel, setAccountLabel] = useState<string>('');

  const handleSignIn = async () => {
    const params = new URLSearchParams(window.location.search);
    const state = params.get('state') || '';
    if (!state) {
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

      const response = await fetch('/__desktop_auth_callback', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ state, idToken, accessToken }),
      });
      if (!response.ok) {
        throw new Error('Приложение не приняло ответ авторизации. Запустите вход заново.');
      }

      setAccountLabel(result.user.displayName || result.user.email || 'Аккаунт Google');
      setStatus('success');
    } catch (err) {
      const raw = err instanceof Error ? err.message : String(err);
      if (raw.includes('popup-closed-by-user')) {
        setErrorText('Окно входа Google было закрыто до завершения. Нажмите кнопку ещё раз.');
      } else if (raw.includes('popup-blocked')) {
        setErrorText('Браузер заблокировал всплывающее окно Google. Разрешите всплывающие окна для localhost.');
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
                Локальный мост работает только на 127.0.0.1 и автоматически закрывается сразу
                после авторизации.
              </span>
            </div>
          </>
        )}
      </div>
    </div>
  );
}
