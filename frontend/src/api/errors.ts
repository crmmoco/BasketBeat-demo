import type { ErrorResponse } from "./types";

export class ApiError extends Error {
  readonly code: string;
  readonly fieldErrors: Record<string, string[]>;
  readonly isNetworkError: boolean;

  constructor(code: string, message: string, fieldErrors: Record<string, string[]> = {}, isNetworkError = false) {
    super(message);
    this.name = "ApiError";
    this.code = code;
    this.fieldErrors = fieldErrors;
    this.isNetworkError = isNetworkError;
  }
}

export function isApiError(error: unknown): error is ApiError {
  return error instanceof ApiError;
}

export function userMessage(error: unknown): string {
  if (!(error instanceof ApiError)) return "Не удалось выполнить действие. Попробуйте ещё раз.";

  const messages: Record<string, string> = {
    NETWORK_ERROR: "Не удалось связаться с сервером. Проверьте соединение.",
    PRODUCT_ALREADY_EXISTS: "Товар с таким названием уже есть в каталоге.",
    PRODUCT_NOT_FOUND: "Этот товар уже недоступен. Обновите каталог.",
    PURCHASE_NOT_FOUND: "Покупка не найдена. Обновите историю.",
    SHOPPING_ITEM_NOT_FOUND: "Позиция уже отсутствует в списке.",
    ACTIVE_ITEM_EXISTS: "Этот товар уже есть в списке к покупке.",
    ITEM_ALREADY_COMPLETED: "Эта позиция уже отмечена как купленная.",
    LEGACY_COMPLETED_ITEM: "Для старой позиции нет записи о покупке. Удалите её из списка.",
    PURCHASE_LINKED_TO_SHOPPING_ITEM: "Сначала удалите завершённую позицию из списка покупок.",
    VALIDATION_ERROR: "Проверьте введённые данные.",
    MALFORMED_REQUEST: "Не получилось прочитать запрос. Проверьте данные и попробуйте снова.",
    RECEIPT_DRAFT_EXPIRED: "Срок действия черновика истёк. Загрузите чек ещё раз.",
    RECEIPT_DRAFT_NOT_FOUND: "Черновик чека не найден. Загрузите чек ещё раз.",
    RECEIPT_DRAFT_LOCKED: "Этот черновик уже подтверждён и больше не редактируется.",
    RECEIPT_TOO_LARGE: "Фото больше 10 MiB. Выберите файл меньшего размера.",
    UNSUPPORTED_RECEIPT_FORMAT: "Формат не поддерживается. Загрузите JPEG, PNG или WebP.",
    RECEIPT_NOT_READABLE: "Не удалось распознать строки. Снимите чек целиком, без бликов и размытия.",
    RECEIPT_REVIEW_INCOMPLETE: "Заполните дату, товар и количество для каждой включённой строки.",
    RECEIPT_RECOGNITION_UNAVAILABLE: "Распознавание временно недоступно. Попробуйте загрузить чек позже.",
  };

  return messages[error.code] ?? (error.message || "Не удалось выполнить действие.");
}

export function isErrorResponse(value: unknown): value is ErrorResponse {
  if (typeof value !== "object" || value === null) return false;
  const body = value as Partial<ErrorResponse>;
  return typeof body.code === "string" && typeof body.message === "string" && body.fieldErrors !== null && typeof body.fieldErrors === "object";
}
