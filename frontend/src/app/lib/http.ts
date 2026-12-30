import { serverErrorText } from "./serverErrorText.ts";

export class ApiError extends Error {
  constructor(
    public status: number,
    message: string,
  ) {
    super(message);
  }
}
const baseUrl = (import.meta.env.VITE_API_BASE_URL || "").replace(/\/$/, "");
export const apiUrl = (path: string) => `${baseUrl}/api/v1${path}`;

export async function http<T>(
  path: string,
  options: RequestInit = {},
): Promise<T> {
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 30000);
  try {
    const response = await fetch(apiUrl(path), {
      ...options,
      credentials: "include",
      signal: options.signal ?? controller.signal,
      headers: {
        ...(options.body instanceof FormData
          ? {}
          : { "Content-Type": "application/json" }),
        ...options.headers,
      },
    });
    if (response.status === 204) return undefined as T;
    const data = await response.json().catch(() => null);
    if (!response.ok) {
      const errors = data?.errors
        ? Object.values(data.errors).flat().join(" ")
        : "";
      throw new ApiError(
        response.status,
        serverErrorText(errors || data?.title || `Chưa thực hiện được (mã ${response.status}). Vui lòng thử lại.`),
      );
    }
    return data as T;
  } finally {
    clearTimeout(timeout);
  }
}
