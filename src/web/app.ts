import { mountLogin } from './ui/login';

export type Session = { uid: string; email: string };
export type AppDeps = {
  root: HTMLElement;
  onAuthChange(listener: (session: Session | null) => void): () => void;
  signIn(email: string, password: string): Promise<void>;
  signOut(): Promise<void>;
  /** 로그인 화면의 "비밀번호를 잊었습니다". 실패는 { code }를 던진다. */
  resetPassword(email: string): Promise<void>;
  /** 로그인 화면 밑에 적을 까닭(위젯에서 연 화면이 로그인을 이어받지 못했을 때). 없으면 빈 글. */
  loginNote?(): string;
  mountMain(root: HTMLElement, session: Session): { destroy(): void };
};

export function createApp(deps: AppDeps): { destroy(): void } {
  let current: { destroy(): void } | null = null;
  const show = (session: Session | null) => {
    current?.destroy();
    current = session ? deps.mountMain(deps.root, session) : mountLogin(deps.root, { signIn: deps.signIn, resetPassword: deps.resetPassword, note: deps.loginNote?.() ?? '' });
  };
  const unsubscribe = deps.onAuthChange(show);
  return {
    destroy() {
      unsubscribe();
      current?.destroy();
      current = null;
    },
  };
}
