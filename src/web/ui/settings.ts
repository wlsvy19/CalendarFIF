import { dismiss } from './sheetMotion';
import { attachSwipeToClose } from './sheetSwipe';
import type { Prefs } from '../prefs';
import { prefsSection } from './prefsSection';
import { widgetSection, type WidgetInstallDeps } from './widgetInstall';
import { pushSection, type PushSectionDeps } from './pushSection';

export type AccountProps = {
  email: string;
  /** 대기 중인 편집의 수. 열려 있는 동안 바뀌는 화면(따로 뜨는 설정 창)은 그때의 값을 주는 getter로 준다. */
  pending: number;
  storageOk: boolean;
  corruptFound: boolean;
  onSignOut(): void;
  /** 로그아웃을 누르면 대기 건수를 보기 전에 부른다(달력에서 적던 메모를 저장한다). */
  onBeforeSignOut?(): void;
  /** 로그아웃과 사용자 관리를 지금 할 수 없는 까닭. 있으면 단추 밑에 보이고 하지 않는다. */
  blockedBy?(): string | null;
  /** 주면 "비밀번호 변경"을 보인다. 결과 문구를 돌려준다. */
  onChangePassword?(current: string, next: string): Promise<{ ok: boolean; message: string }>;
  /** 주면 "사용자 관리" 단추를 보인다(관리자). */
  onManageUsers?(): void;
  /** 비밀번호 칸에 적은 글이 있거나 바꾸는 중이면 true, 그렇지 않게 되면 false. 바뀔 때만 부른다. */
  onPasswordBusy?(busy: boolean): void;
  /** 주면 맨 아래에 앱 버전을 보인다(package.json의 version). */
  version?: string;
};

const PASSWORD_DONE_MS = 1500;

// "비밀번호" 칸. 단추를 누르면 그 자리가 폼으로 바뀐다. onCleanup에는 화면이 사라질 때 부를 함수를 맡긴다.
function passwordField(
  onChange: NonNullable<AccountProps['onChangePassword']>,
  onBusy: AccountProps['onPasswordBusy'],
  onCleanup?: (fn: () => void) => void,
): HTMLElement {
  const field = document.createElement('div');
  field.className = 'field';
  field.innerHTML = `
    <span class="field-label">비밀번호</span>
    <div class="account-pw"></div>`;
  const slot = field.querySelector<HTMLElement>('.account-pw')!;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let disposed = false;
  let busy = false;
  const reportBusy = (next: boolean): void => {
    if (next === busy) return;
    busy = next;
    onBusy?.(next);
  };
  onCleanup?.(() => {
    disposed = true;
    clearTimeout(timer);
  });
  // 처리 중에는 초점이 시트(tabindex -1)에 있어야 Escape와 Tab 가두기가 계속 듣는다.
  // 초점은 칸이 놓인 문서에서 본다(PC 앱의 설정은 따로 뜨는 창에 있다).
  const active = (): Element | null => field.ownerDocument.activeElement;
  const focusIdle = (holder: HTMLElement | null): boolean => active() === holder || active() === field.ownerDocument.body || active() === null;
  const showButton = (): void => {
    clearTimeout(timer);
    const holder = slot.closest<HTMLElement>('[tabindex="-1"]');
    const hadFocus = slot.contains(active()) || focusIdle(holder);
    const b = document.createElement('button');
    b.type = 'button';
    b.className = 'settings-btn';
    b.textContent = '비밀번호 변경';
    b.addEventListener('click', showForm);
    slot.replaceChildren(b);
    reportBusy(false);
    if (hadFocus && field.isConnected && focusIdle(holder)) b.focus({ preventScroll: true });
  };
  const showForm = (): void => {
    const form = document.createElement('form');
    form.className = 'account-pw-form';
    form.noValidate = true;
    form.innerHTML = `
      <input type="password" name="current" autocomplete="current-password" placeholder="지금 비밀번호">
      <input type="password" name="next" autocomplete="new-password" placeholder="새 비밀번호 (8자 이상)">
      <div class="account-pw-actions">
        <button type="submit" class="donebtn">바꾸기</button>
        <button type="button" class="donebtn cancel">취소</button>
      </div>
      <p class="settings-note" role="status"></p>`;
    const current = form.querySelector<HTMLInputElement>('input[name="current"]')!;
    const next = form.querySelector<HTMLInputElement>('input[name="next"]')!;
    const note = form.querySelector<HTMLElement>('.settings-note')!;
    const controls = form.querySelectorAll<HTMLInputElement | HTMLButtonElement>('input, button');
    // 적은 글이 있거나 잠겨 있는(보내는 중이거나 결과를 보이는) 동안은 바쁘다.
    const checkBusy = (): void => reportBusy(current.value !== '' || next.value !== '' || current.disabled);
    const setBusy = (on: boolean): void => {
      controls.forEach((c) => (c.disabled = on));
      checkBusy();
    };
    form.addEventListener('input', checkBusy);
    form.querySelector('.cancel')!.addEventListener('click', showButton);
    form.addEventListener('submit', (event) => {
      event.preventDefault();
      if (current.disabled || disposed) return;
      const origin = active() as HTMLElement | null;
      const holder = form.closest<HTMLElement>('[tabindex="-1"]');
      const hadFocus = form.contains(origin);
      if (hadFocus) holder?.focus({ preventScroll: true });
      setBusy(true);
      let pending: Promise<{ ok: boolean; message: string }>;
      try {
        pending = onChange(current.value, next.value);
      } catch (e) {
        pending = Promise.reject(e);
      }
      const reenable = (): void => {
        setBusy(false);
        if (hadFocus && focusIdle(holder) && origin?.isConnected) origin.focus({ preventScroll: true });
      };
      pending.then(
        (result) => {
          if (disposed || !form.isConnected) return;
          note.textContent = result.message;
          if (result.ok) {
            // 결과를 보이는 동안은 폼을 잠가 둔다. 그 사이 다시 보내면 첫 요청의 타이머가 폼을 바꿔 버린다.
            current.value = '';
            next.value = '';
            timer = setTimeout(() => {
              if (!field.isConnected) return;
              showButton();
            }, PASSWORD_DONE_MS);
            return;
          }
          reenable();
        },
        () => {
          if (disposed || !form.isConnected) return;
          note.textContent = '바꾸지 못했습니다.';
          reenable();
        },
      );
    });
    slot.replaceChildren(form);
    current.focus();
  };
  showButton();
  return field;
}

function usersField(onManage: () => void): HTMLElement {
  const field = document.createElement('div');
  field.className = 'field';
  field.innerHTML = `
    <span class="field-label">사용자</span>
    <button type="button" class="settings-btn">사용자 관리</button>`;
  field.querySelector('button')!.addEventListener('click', onManage);
  return field;
}

export type AccountSection = {
  el: HTMLElement;
  /** 열린 뒤에 관리자인지 알게 되면 부른다: 주면 "사용자 관리"를 제자리(동기화 뒤)에 두고, 안 주면 뺀다. 다른 칸은 그대로다. */
  setManageUsers(onManage: (() => void) | undefined): void;
  /** 대기 건수(props.pending)가 바뀌었다. 적어 둔 건수를 고치고, 다 올라갔으면 로그아웃을 묻던 것을 거둔다. */
  pendingChanged(): void;
};

// 계정, 동기화, (사용자), (비밀번호), (extra), 로그아웃. 웹앱 설정 화면과 PC 앱 설정의 계정 쪽이 함께 쓴다.
// 감싸는 요소는 상자를 만들지 않아서(display: contents) 자식들이 시트의 세로 배치에 그대로 놓인다.
export function accountSection(props: AccountProps, extra?: HTMLElement, onCleanup?: (fn: () => void) => void): AccountSection {
  const el = document.createElement('div');
  el.style.display = 'contents';
  el.innerHTML = `
    <div class="field">
      <span class="field-label">계정</span>
      <p class="settings-email"></p>
    </div>
    <div class="field">
      <span class="field-label">동기화</span>
      <p class="settings-pending"></p>
      <p class="settings-warn settings-storage" hidden>이 브라우저에서는 대기 중인 편집을 저장할 수 없습니다. 연결이 끊긴 채로 창을 닫으면 편집이 사라집니다.</p>
      <p class="settings-warn settings-corrupt" hidden>대기 중이던 편집 기록이 깨져 있어 따로 보관했습니다.</p>
    </div>
    <div class="field settings-signout">
      <p class="settings-warn settings-confirm" role="alert" hidden></p>
      <button type="button" class="settings-btn signout">로그아웃</button>
      <button type="button" class="settings-btn danger" hidden>그래도 로그아웃</button>
    </div>`;
  el.querySelector('.settings-email')!.textContent = props.email;
  const pendingText = el.querySelector('.settings-pending')!;
  const showPending = (): void => {
    pendingText.textContent = `대기 중인 편집 ${props.pending}건`;
  };
  showPending();
  el.querySelector<HTMLElement>('.settings-storage')!.hidden = props.storageOk;
  el.querySelector<HTMLElement>('.settings-corrupt')!.hidden = !props.corruptFound;
  const signOutField = el.querySelector('.settings-signout')!;
  const syncField = el.querySelector('.settings-pending')!.closest('.field')!;
  let manage: (() => void) | undefined;
  let users: HTMLElement | null = null;
  // 막는 까닭이 있으면 누른 단추 밑에 적고 하지 않는다.
  const note = document.createElement('p');
  note.className = 'settings-warn settings-blocked';
  note.setAttribute('role', 'alert');
  const passes = (field: Element): boolean => {
    const reason = props.blockedBy?.() ?? null;
    note.remove();
    if (reason === null) return true;
    note.textContent = reason;
    field.append(note);
    return false;
  };
  const setManageUsers = (onManage: (() => void) | undefined): void => {
    manage = onManage;
    if (onManage && !users) {
      const field = usersField(() => {
        if (passes(field)) manage?.();
      });
      users = field;
      syncField.after(users);
    } else if (!onManage && users) {
      users.remove();
      users = null;
    }
  };
  setManageUsers(props.onManageUsers);
  if (props.onChangePassword) signOutField.before(passwordField(props.onChangePassword, props.onPasswordBusy, onCleanup));
  if (extra) signOutField.before(extra);
  if (props.version) {
    const version = document.createElement('div');
    version.className = 'field';
    version.innerHTML = '<span class="field-label">앱 버전</span><p class="settings-version"></p>';
    version.querySelector('.settings-version')!.textContent = `CalendarFIF ${props.version}`;
    el.append(version);
  }
  const signOutBtn = el.querySelector<HTMLButtonElement>('.signout')!;
  const forceBtn = el.querySelector<HTMLButtonElement>('.danger')!;
  const confirmText = el.querySelector<HTMLElement>('.settings-confirm')!;
  const ask = (on: boolean): void => {
    confirmText.textContent = on ? `아직 올리지 못한 편집이 ${props.pending}건 있습니다. 로그아웃하면 이 기기에 남습니다.` : '';
    confirmText.hidden = !on;
    forceBtn.hidden = !on;
    signOutBtn.hidden = on;
  };
  signOutBtn.addEventListener('click', () => {
    if (!passes(signOutField)) return;
    props.onBeforeSignOut?.();
    if (props.pending <= 0) {
      props.onSignOut();
      return;
    }
    showPending();
    ask(true);
    forceBtn.focus();
  });
  forceBtn.addEventListener('click', () => {
    if (!passes(signOutField)) return;
    props.onBeforeSignOut?.();
    props.onSignOut();
  });
  const pendingChanged = (): void => {
    showPending();
    if (!forceBtn.hidden) ask(props.pending > 0);
  };
  return { el, setManageUsers, pendingChanged };
}

export function mountSettings(
  root: HTMLElement,
  props: {
    email: string;
    pending: number;
    storageOk: boolean;
    corruptFound: boolean;
    onSignOut(): void;
    onClose(): void;
    onChangePassword?: AccountProps['onChangePassword'];
    onManageUsers?: AccountProps['onManageUsers'];
    onPasswordBusy?: AccountProps['onPasswordBusy'];
    version?: AccountProps['version'];
    /** 주면 "위젯" 칸(스크립트 복사와 설치 방법)을 보인다. 웹앱의 설정 화면만 준다. */
    widget?: WidgetInstallDeps;
    /** 주면 맨 위에 화면·달력·메모 칸을 보인다. 고르면 바로 onChange에 새 설정을 준다. 웹앱의 설정 화면만 준다. */
    prefs?: { value: Prefs; onChange(next: Prefs): void };
    /** 주면 "알림" 칸(푸시 알림 켜기/끄기 스위치)을 보인다. 웹앱의 설정 화면만 준다. */
    push?: PushSectionDeps;
  },
): { destroy(): void; setManageUsers: AccountSection['setManageUsers'] } {
  const previouslyFocused = document.activeElement as HTMLElement | null;
  const scrim = document.createElement('div');
  scrim.className = 'scrim';
  const sheet = document.createElement('div');
  sheet.className = 'sheet settings';
  sheet.setAttribute('role', 'dialog');
  sheet.setAttribute('aria-modal', 'true');
  sheet.setAttribute('aria-labelledby', 'settingsTitle');
  sheet.tabIndex = -1;
  sheet.innerHTML = `
    <div class="sheet-bar">
      <span></span>
      <h3 id="settingsTitle">설정</h3>
      <button type="button" class="textbtn end">닫기</button>
    </div>`;
  const closeBtn = sheet.querySelector<HTMLButtonElement>('.textbtn.end')!;

  // 닫기와 로그아웃은 합쳐서 한 번만 전달한다. 화면이 닫히기 전에 같은 입력이 다시 와도 무시한다.
  let finished = false;
  const close = (): void => {
    if (finished) return;
    finished = true;
    props.onClose();
  };
  const signOut = (): void => {
    if (finished) return;
    finished = true;
    props.onSignOut();
  };
  closeBtn.addEventListener('click', close);
  scrim.addEventListener('click', close);
  const cleanups: Array<() => void> = [];
  const account = accountSection({ ...props, onSignOut: signOut }, props.widget ? widgetSection(props.widget) : undefined, (fn) => cleanups.push(fn));
  if (props.prefs) sheet.append(prefsSection({ prefs: props.prefs.value, onChange: props.prefs.onChange }));
  if (props.push) {
    const push = pushSection(props.push);
    cleanups.push(() => push.destroy());
    sheet.append(push.el);
  }
  sheet.append(account.el);
  sheet.addEventListener('keydown', (e) => {
    if (e.isComposing) return;
    if (e.key === 'Escape') {
      e.preventDefault();
      close();
      return;
    }
    if (e.key !== 'Tab') return;
    const stops = [...sheet.querySelectorAll<HTMLElement>('button, input, summary, textarea')].filter(
      (el) => !el.hidden && !(el as HTMLButtonElement).disabled && !el.closest('[hidden]'),
    );
    const first = stops[0];
    const last = stops[stops.length - 1];
    if (e.shiftKey && (document.activeElement === first || document.activeElement === sheet)) {
      e.preventDefault();
      last.focus();
    } else if (!e.shiftKey && document.activeElement === last) {
      e.preventDefault();
      first.focus();
    }
  });

  root.append(scrim, sheet);
  document.documentElement.classList.add('sheet-open');
  // 폰 화면에서는 아래로 끌어도 닫힌다(목록이 맨 위일 때). 닫기 단추와 같다.
  const swipe = attachSwipeToClose(sheet, scrim, { onClose: close });
  sheet.focus();

  return {
    setManageUsers: account.setManageUsers,
    destroy() {
      for (const fn of cleanups) fn();
      document.documentElement.classList.remove('sheet-open');
      swipe.destroy();
      dismiss(scrim, sheet);
      if (previouslyFocused?.isConnected) previouslyFocused.focus({ preventScroll: true });
    },
  };
}
