// sessionStorage key for the message shown on the login page after a session ends
// (idle timeout, login on another device, account deactivated). Read once by the login page.
export const LOGOUT_NOTICE_KEY = 'katondo_logout_notice';

// Generic reason, used when the session ended server-side without the socket notice arriving
export const SESSION_ENDED_NOTICE = 'A sessão foi terminada (inactividade, início de sessão noutro dispositivo ou acção de um administrador). Inicie sessão novamente.';
