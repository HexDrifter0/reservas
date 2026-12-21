// Fetch wrapper for the panel. Errors come back as ApiError with the server's code.
export class ApiError extends Error {
  constructor(
    public status: number,
    public code: string,
    public data: Record<string, unknown> = {},
  ) {
    super(code);
  }
}

export async function api<T = Record<string, unknown>>(path: string, init: { method?: string; body?: unknown } = {}): Promise<T> {
  let res: Response;
  try {
    res = await fetch(path, {
      method: init.method ?? (init.body !== undefined ? 'POST' : 'GET'),
      headers: init.body !== undefined ? { 'Content-Type': 'application/json' } : undefined,
      body: init.body !== undefined ? JSON.stringify(init.body) : undefined,
      credentials: 'same-origin',
    });
  } catch {
    throw new ApiError(0, 'offline');
  }
  const data = (await res.json().catch(() => ({}))) as Record<string, unknown>;
  if (!res.ok) throw new ApiError(res.status, String(data.error ?? 'server_error'), data);
  return data as T;
}

/** Spanish text for error codes the owner can see. */
export const ERRORS: Record<string, string> = {
  offline: 'Sin conexión. Revisa internet y prueba otra vez.',
  bad_credentials: 'Negocio, usuario o contraseña incorrectos.',
  locked: 'Demasiados intentos. Espera 15 minutos.',
  rate_limited: 'Demasiados intentos seguidos. Espera un poco.',
  signed_out: 'Tu sesión ha caducado. Entra otra vez.',
  username_invalid: 'El usuario necesita de 3 a 40 letras minúsculas, números, puntos, guiones o guiones bajos.',
  username_same: 'Ese ya es tu usuario.',
  username_taken: 'Ese usuario ya existe en este negocio.',
  password_short: 'La contraseña nueva necesita al menos 12 caracteres.',
  password_long: 'La contraseña nueva es demasiado larga.',
  password_weak: 'Esa contraseña es muy fácil de adivinar. Prueba una frase.',
  password_same: 'La contraseña nueva tiene que ser distinta.',
  demo: 'En la demo no se puede cambiar la contraseña.',
  invalid: 'Revisa los datos.',
  server_error: 'Algo ha fallado. Prueba otra vez en un momento.',
};

export const errorText = (e: unknown) => (e instanceof ApiError ? ERRORS[e.code] ?? ERRORS.server_error! : ERRORS.server_error!);
