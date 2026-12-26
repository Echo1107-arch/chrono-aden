import { Component, type ErrorInfo, type ReactNode } from 'react';
import { AlertTriangle, RotateCcw } from 'lucide-react';

interface Props {
  children: ReactNode;
  onReset?: () => void;
}

interface State {
  hasError: boolean;
  message: string;
}

export class CloudErrorBoundary extends Component<Props, State> {
  state: State = {
    hasError: false,
    message: '',
  };

  static getDerivedStateFromError(error: Error): State {
    let readable = error.message || 'Неизвестная ошибка облачной синхронизации.';
    try {
      const parsed = JSON.parse(error.message) as { error?: string; operationType?: string };
      if (parsed?.error) {
        if (parsed.error.toLowerCase().includes('permission') || parsed.error.includes('insufficient')) {
          readable =
            'Недостаточно прав для доступа к облаку. Проверьте, что вы вошли в аккаунт Google с подтверждённой почтой и правила Firestore развёрнуты.';
        } else {
          readable = parsed.error;
        }
      }
    } catch {
      // Plain error message
    }
    return { hasError: true, message: readable };
  }

  componentDidCatch(error: Error, info: ErrorInfo) {
    console.error('CloudErrorBoundary caught:', error, info);
  }

  private handleReset = () => {
    this.setState({ hasError: false, message: '' });
    this.props.onReset?.();
  };

  render() {
    if (this.state.hasError) {
      return (
        <div className="bg-[#131820] border border-[#5B252B] rounded-lg p-6 max-w-xl mx-auto my-8 space-y-4">
          <div className="flex items-start gap-3">
            <AlertTriangle className="w-5 h-5 text-[#F87171] shrink-0 mt-0.5" />
            <div className="space-y-1.5">
              <h2 className="text-base font-semibold text-[#F1F5F9]">
                Ошибка облачной синхронизации
              </h2>
              <p className="text-sm text-[#9BA6B8] leading-relaxed">{this.state.message}</p>
            </div>
          </div>
          <div className="flex items-center gap-2 pt-1">
            <button
              type="button"
              onClick={this.handleReset}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold text-[#111317] bg-[#D4A14A] hover:bg-[#E2B361] rounded-md transition-colors"
            >
              <RotateCcw className="w-3.5 h-3.5" />
              Повторить
            </button>
          </div>
        </div>
      );
    }

    return this.props.children;
  }
}
