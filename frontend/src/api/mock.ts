import { ApiError } from "./errors";
import type { BasketBeatApi } from "./adapter";
import type {
  CompleteShoppingRequest,
  CompletedShopping,
  AvailablePrediction,
  Product,
  ProductRequest,
  Purchase,
  PurchaseRequest,
  Prediction,
  ReceiptConfirmation,
  ReceiptImportDraft,
  ReceiptImportDraftLine,
  ReceiptLineNameSuggestion,
  ReceiptImportReviewRequest,
  ReceiptNameSuggestions,
  ShoppingItem,
  ShoppingItemRequest,
  ShoppingQuantityRequest,
} from "./types";

interface DemoStore {
  products: Product[];
  purchases: Purchase[];
  shoppingItems: ShoppingItem[];
  nextProductId: number;
  nextPurchaseId: number;
  nextShoppingId: number;
  receiptDrafts?: Record<string, StoredReceiptDraft>;
  receiptNameSuggestionJobs?: Record<string, StoredNameSuggestionJob>;
  expiredReceiptDrafts?: Record<string, string>;
}

interface StoredReceiptDraft extends ReceiptImportDraft {
  reviewSaved: boolean;
  confirmation: ReceiptConfirmation | null;
}

interface StoredNameSuggestionJob {
  response: ReceiptNameSuggestions;
  pollsRemaining: number;
}

const storageKey = "basketbeat:front-01-demo-v1";

function today(): string {
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone: "Europe/Moscow",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).formatToParts(new Date());
  const part = (type: string) => parts.find((entry) => entry.type === type)?.value ?? "00";
  return part("year") + "-" + part("month") + "-" + part("day");
}

function pad(value: number): string {
  return String(value).padStart(2, "0");
}

function dateDaysAgo(days: number): string {
  const date = new Date(today() + "T00:00:00Z");
  date.setUTCDate(date.getUTCDate() - days);
  return date.toISOString().slice(0, 10);
}

function localDateTime(): string {
  const date = new Date();
  return [
    date.getFullYear(),
    "-",
    pad(date.getMonth() + 1),
    "-",
    pad(date.getDate()),
    "T",
    pad(date.getHours()),
    ":",
    pad(date.getMinutes()),
    ":",
    pad(date.getSeconds()),
  ].join("");
}

function createDemoStore(): DemoStore {
  const createdAt = localDateTime();
  const products: Product[] = [
    { id: 1, name: "Молоко 3,2%", category: "DAIRY", unit: "LITER", createdAt },
    { id: 2, name: "Яйца, 10 шт.", category: "DAIRY", unit: "PACK", createdAt },
    { id: 3, name: "Хлеб цельнозерновой", category: "BAKERY", unit: "PIECE", createdAt },
    { id: 4, name: "Яблоки", category: "FRUITS", unit: "KG", createdAt },
  ];
  const purchases: Purchase[] = [
    {
      id: 101,
      productId: 1,
      productName: products[0]!.name,
      purchaseDate: dateDaysAgo(4),
      quantity: 1,
      price: 92.5,
      createdAt,
    },
    {
      id: 102,
      productId: 2,
      productName: products[1]!.name,
      purchaseDate: dateDaysAgo(3),
      quantity: 1,
      price: 128,
      createdAt,
    },
    {
      id: 103,
      productId: 3,
      productName: products[2]!.name,
      purchaseDate: dateDaysAgo(1),
      quantity: 1,
      price: null,
      createdAt,
    },
  ];
  const shoppingItems: ShoppingItem[] = [
    {
      id: 201,
      productId: 1,
      productName: products[0]!.name,
      quantity: 1,
      purchased: false,
      purchaseId: null,
      createdAt,
    },
    {
      id: 202,
      productId: 4,
      productName: products[3]!.name,
      quantity: 0.5,
      purchased: false,
      purchaseId: null,
      createdAt,
    },
    {
      id: 203,
      productId: 2,
      productName: products[1]!.name,
      quantity: 1,
      purchased: true,
      purchaseId: 102,
      createdAt,
    },
  ];
  return {
    products,
    purchases,
    shoppingItems,
    nextProductId: 5,
    nextPurchaseId: 104,
    nextShoppingId: 204,
  };
}

function readStore(): DemoStore {
  try {
    const saved = window.localStorage.getItem(storageKey);
    if (saved) {
      const parsed = JSON.parse(saved) as DemoStore;
      if (Array.isArray(parsed.products) && Array.isArray(parsed.purchases) && Array.isArray(parsed.shoppingItems)) {
        return parsed;
      }
    }
  } catch {
    // A blocked or invalid browser storage should not keep the demo from starting.
  }
  return createDemoStore();
}

let store = readStore();
store.receiptDrafts ??= {};
store.receiptNameSuggestionJobs ??= {};
store.expiredReceiptDrafts ??= {};

function persist(): void {
  try {
    window.localStorage.setItem(storageKey, JSON.stringify(store));
  } catch {
    // The demo still works for the current page if browser storage is unavailable.
  }
}

function clone<T>(value: T): T {
  if (value === undefined) return value;
  return JSON.parse(JSON.stringify(value)) as T;
}

function wait<T>(value: T): Promise<T> {
  return new Promise((resolve) => window.setTimeout(() => resolve(clone(value)), 130));
}

function notFound(code: string, message: string): ApiError {
  return new ApiError(code, message);
}

function validateQuantity(value: number, field = "quantity"): void {
  if (!Number.isFinite(value) || value < 0.001 || value > 9999999.999 || !Number.isInteger(value * 1000)) {
    throw new ApiError("VALIDATION_ERROR", "Проверьте введённые данные.", {
      [field]: ["Укажите число от 0,001 до 9 999 999,999, не более трёх знаков после запятой."],
    });
  }
}

function validatePrice(value: number | null | undefined): void {
  if (value == null) return;
  if (!Number.isFinite(value) || value < 0 || value > 99999999.99 || !Number.isInteger(value * 100)) {
    throw new ApiError("VALIDATION_ERROR", "Проверьте введённые данные.", {
      price: ["Укажите общую стоимость от 0 до 99 999 999,99, не более двух знаков после запятой."],
    });
  }
}

function normalizeName(name: string): string {
  return name.trim().replace(/\s+/g, " ");
}

function productFor(id: number): Product {
  const product = store.products.find((candidate) => candidate.id === id);
  if (!product) throw notFound("PRODUCT_NOT_FOUND", "Товар не найден.");
  return product;
}

function dateAfterDays(value: string, days: number): string {
  const date = new Date(value + "T00:00:00Z");
  date.setUTCDate(date.getUTCDate() + days);
  return date.toISOString().slice(0, 10);
}

function daysBetween(earlier: string, later: string): number {
  return Math.round((Date.parse(later + "T00:00:00Z") - Date.parse(earlier + "T00:00:00Z")) / 86400000);
}

function predictionFor(productId: number): Prediction {
  const product = productFor(productId);
  const quantitiesByDate = new Map<string, number>();
  for (const purchase of store.purchases) {
    if (purchase.productId !== productId) continue;
    const milliQuantity = Math.round(purchase.quantity * 1000);
    quantitiesByDate.set(purchase.purchaseDate, (quantitiesByDate.get(purchase.purchaseDate) ?? 0) + milliQuantity);
  }
  const observations = Array.from(quantitiesByDate.entries()).sort(([left], [right]) => left.localeCompare(right));
  if (observations.length < 2) {
    return {
      productId: product.id,
      productName: product.name,
      purchaseCount: observations.length,
      reason: "Для прогноза нужны покупки как минимум в два разных дня.",
      status: "INSUFFICIENT_HISTORY",
      averageIntervalDays: null,
      predictedDate: null,
      suggestedQuantity: null,
      isDue: false,
    };
  }

  const intervals = observations.slice(1).map(([date], index) => daysBetween(observations[index]![0], date));
  const intervalTotal = intervals.reduce((sum, interval) => sum + interval, 0);
  const averageIntervalDays = Math.max(1, Math.floor(intervalTotal / intervals.length + 0.5));
  const quantityTotal = observations.reduce((sum, [, quantity]) => sum + quantity, 0);
  const suggestedQuantity = Math.max(0.001, Math.round(quantityTotal / observations.length) / 1000);
  const predictedDate = dateAfterDays(observations[observations.length - 1]![0], averageIntervalDays);
  const isDue = predictedDate <= today();
  return {
    productId: product.id,
    productName: product.name,
    purchaseCount: observations.length,
    reason: `Оценка основана на ${observations.length} днях покупок; средний интервал — ${averageIntervalDays} дн.`,
    status: "AVAILABLE",
    averageIntervalDays,
    predictedDate,
    suggestedQuantity,
    isDue,
  };
}

function createShoppingItem(request: ShoppingItemRequest): ShoppingItem {
  const product = productFor(request.productId);
  validateQuantity(request.quantity);
  if (store.shoppingItems.some((item) => item.productId === product.id && !item.purchased)) {
    throw new ApiError("ACTIVE_ITEM_EXISTS", "Товар уже есть в списке к покупке.");
  }
  const item: ShoppingItem = {
    id: store.nextShoppingId,
    productId: product.id,
    productName: product.name,
    quantity: request.quantity,
    purchased: false,
    purchaseId: null,
    createdAt: localDateTime(),
  };
  store.nextShoppingId += 1;
  store.shoppingItems.push(item);
  persist();
  return item;
}

function purchaseFor(request: PurchaseRequest): Purchase {
  const product = productFor(request.productId);
  validateQuantity(request.quantity);
  validatePrice(request.price);
  if (request.purchaseDate > today()) {
    throw new ApiError("VALIDATION_ERROR", "Проверьте введённые данные.", {
      purchaseDate: ["Дата покупки не может быть в будущем."],
    });
  }
  const purchase: Purchase = {
    id: store.nextPurchaseId,
    productId: product.id,
    productName: product.name,
    purchaseDate: request.purchaseDate,
    quantity: request.quantity,
    price: request.price ?? null,
    createdAt: localDateTime(),
  };
  store.nextPurchaseId += 1;
  store.purchases.push(purchase);
  return purchase;
}

function offsetDateTime(daysFromNow: number): string {
  const date = new Date(Date.now() + daysFromNow * 86400000);
  const parts = new Intl.DateTimeFormat("en-GB", {
    timeZone: "Europe/Moscow",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
    hourCycle: "h23",
  }).formatToParts(date);
  const part = (type: string) => parts.find((entry) => entry.type === type)?.value ?? "00";
  return `${part("year")}-${part("month")}-${part("day")}T${part("hour")}:${part("minute")}:${part("second")}+03:00`;
}

function publicDraft(draft: StoredReceiptDraft): ReceiptImportDraft {
  const { reviewSaved: _reviewSaved, confirmation: _confirmation, ...response } = draft;
  return response;
}

function receiptDraftOrError(draftId: string): StoredReceiptDraft {
  const draft = store.receiptDrafts?.[draftId];
  if (draft && Date.now() >= new Date(draft.expiresAt).getTime()) {
    delete store.receiptDrafts![draftId];
    store.expiredReceiptDrafts![draftId] = new Date().toISOString();
    persist();
  } else if (draft) {
    return draft;
  }

  const expiredAt = store.expiredReceiptDrafts?.[draftId];
  if (expiredAt && Date.now() < Date.parse(expiredAt) + 30 * 86400000) {
    throw new ApiError("RECEIPT_DRAFT_EXPIRED", "Срок хранения черновика истёк.");
  }
  if (expiredAt) {
    delete store.expiredReceiptDrafts![draftId];
    persist();
  }
  throw notFound("RECEIPT_DRAFT_NOT_FOUND", "Черновик чека не найден.");
}

function validateReceiptDefinition(name: string): string {
  const normalized = normalizeName(name);
  if (!normalized || normalized.length > 255) {
    throw new ApiError("VALIDATION_ERROR", "Проверьте название нового товара.", {
      name: ["Название должно содержать от 1 до 255 символов."],
    });
  }
  return normalized;
}

function validateReceiptDate(value: string | null): asserts value is string {
  if (!value || !/^\d{4}-\d{2}-\d{2}$/.test(value) || value > today()) {
    throw new ApiError("RECEIPT_REVIEW_INCOMPLETE", "Укажите дату покупки не позже сегодняшнего дня.");
  }
}

async function validateMockReceiptImage(image: File): Promise<void> {
  if (!image.size) throw new ApiError("VALIDATION_ERROR", "Загрузите непустое фото чека.");
  if (image.size > 10 * 1024 * 1024) throw new ApiError("RECEIPT_TOO_LARGE", "Фото чека не должно превышать 10 MiB.");
  const bytes = new Uint8Array(await image.slice(0, 32).arrayBuffer());
  const format = bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff
    || [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a].every((byte, index) => bytes[index] === byte)
    || String.fromCharCode(...bytes.slice(0, 4)) === "RIFF" && String.fromCharCode(...bytes.slice(8, 12)) === "WEBP";
  if (!format) throw new ApiError("UNSUPPORTED_RECEIPT_FORMAT", "Требуется фото в формате JPEG, PNG или WebP.");
}

export const mockApi: BasketBeatApi = {
  async getProducts() {
    return wait([...store.products].sort((left, right) => left.id - right.id));
  },

  async searchProducts(name: string) {
    const query = name.trim().toLocaleLowerCase("ru-RU");
    return wait(
      store.products
        .filter((product) => product.name.toLocaleLowerCase("ru-RU").includes(query))
        .sort((left, right) => left.id - right.id),
    );
  },

  async createProduct(request: ProductRequest) {
    const name = normalizeName(request.name);
    if (!name || name.length > 255) {
      throw new ApiError("VALIDATION_ERROR", "Проверьте введённые данные.", {
        name: ["Название должно содержать от 1 до 255 символов."],
      });
    }
    if (store.products.some((product) => product.name.toLocaleLowerCase("ru-RU") === name.toLocaleLowerCase("ru-RU"))) {
      throw new ApiError("PRODUCT_ALREADY_EXISTS", "Товар с таким названием уже есть.", {
        name: ["Такой товар уже есть в каталоге."],
      });
    }
    const product: Product = { ...request, name, id: store.nextProductId, createdAt: localDateTime() };
    store.nextProductId += 1;
    store.products.push(product);
    persist();
    return wait(product);
  },

  async getPurchases() {
    return wait(
      [...store.purchases].sort(
        (left, right) => right.purchaseDate.localeCompare(left.purchaseDate) || right.id - left.id,
      ),
    );
  },

  async createPurchase(request: PurchaseRequest) {
    const purchase = purchaseFor(request);
    persist();
    return wait(purchase);
  },

  async deletePurchase(id: number) {
    const index = store.purchases.findIndex((purchase) => purchase.id === id);
    if (index < 0) throw notFound("PURCHASE_NOT_FOUND", "Покупка не найдена.");
    if (store.shoppingItems.some((item) => item.purchased && item.purchaseId === id)) {
      throw new ApiError("PURCHASE_LINKED_TO_SHOPPING_ITEM", "Покупка связана с завершённой позицией списка.");
    }
    store.purchases.splice(index, 1);
    persist();
    return wait(undefined);
  },

  async getShoppingItems() {
    return wait(
      [...store.shoppingItems].sort(
        (left, right) =>
          Number(left.purchased) - Number(right.purchased) ||
          right.createdAt.localeCompare(left.createdAt) ||
          right.id - left.id,
      ),
    );
  },

  async getRecommendations(dueOnly = true) {
    const productIds = Array.from(new Set(store.purchases.map((purchase) => purchase.productId)));
    const recommendations = productIds
      .map((productId) => predictionFor(productId))
      .filter((prediction): prediction is AvailablePrediction => prediction.status === "AVAILABLE")
      .filter((prediction) => !dueOnly || prediction.isDue)
      .sort((left, right) => left.predictedDate.localeCompare(right.predictedDate) || left.productId - right.productId);
    return wait(recommendations);
  },

  async getPrediction(productId: number) {
    return wait(predictionFor(productId));
  },

  async createReceiptImportDraft(image: File) {
    await validateMockReceiptImage(image);
    const existingProducts = store.products.slice(0, 2);
    const lineSpecs = [
      ...existingProducts.map((product, index) => ({
        originalText: `${product.name}  ${index === 0 ? "1" : "2"}  ${index === 0 ? "92,50" : "128,00"}`,
        name: product.name,
        quantity: index === 0 ? 1 : 2,
        price: index === 0 ? 92.5 : 128,
      })),
      {
        originalText: "Кофе молотый 250 г  349,90",
        name: "Кофе молотый",
        quantity: 1,
        price: 349.9,
      },
    ];
    const lines: ReceiptImportDraftLine[] = lineSpecs.map((spec) => ({
      lineId: window.crypto.randomUUID(),
      originalText: spec.originalText,
      suggestedName: spec.name,
      suggestedQuantity: spec.quantity,
      suggestedPrice: spec.price,
      suggestedUnitPrice: Number((spec.price / spec.quantity).toFixed(2)),
      evidence: spec.originalText,
      validationWarnings: [],
      included: true,
      productId: null,
      newProduct: null,
      quantity: spec.quantity,
      price: spec.price,
    }));
    const draft: StoredReceiptDraft = {
      draftId: window.crypto.randomUUID(),
      status: "REVIEW_READY",
      recognitionStatus: "READY",
      recognitionSource: "GEMINI",
      incomplete: false,
      dateRaw: new Intl.DateTimeFormat("ru-RU").format(new Date(today() + "T00:00:00")),
      suggestedPurchaseDate: today(),
      purchaseDate: today(),
      totalDue: lines.reduce((sum, line) => sum + (line.suggestedPrice ?? 0), 0),
      validationWarnings: [],
      lines,
      confirmedAt: null,
      expiresAt: offsetDateTime(7),
      reviewSaved: false,
      confirmation: null,
    };
    store.receiptDrafts![draft.draftId] = draft;
    const coffee = lines[2];
    const suggestions: ReceiptLineNameSuggestion[] = coffee
      ? [{ lineId: coffee.lineId, suggestedName: "Кофе молотый 250 г" }]
      : [];
    store.receiptNameSuggestionJobs![draft.draftId] = {
      response: { draftId: draft.draftId, status: "PENDING", suggestions },
      pollsRemaining: 2,
    };
    persist();
    return wait(publicDraft(draft));
  },

  async getReceiptImportDraft(draftId: string) {
    return wait(publicDraft(receiptDraftOrError(draftId)));
  },

  async getReceiptImportNameSuggestions(draftId: string) {
    receiptDraftOrError(draftId);
    const job = store.receiptNameSuggestionJobs?.[draftId];
    if (!job) {
      return wait({ draftId, status: "UNAVAILABLE", suggestions: [] } satisfies ReceiptNameSuggestions);
    }
    if (job.response.status === "PENDING") {
      if (job.pollsRemaining > 0) job.pollsRemaining -= 1;
      else job.response.status = "READY";
      persist();
    }
    return wait(job.response);
  },

  async updateReceiptImportReview(draftId: string, request: ReceiptImportReviewRequest) {
    const draft = receiptDraftOrError(draftId);
    if (draft.status === "CONFIRMED") throw new ApiError("RECEIPT_DRAFT_LOCKED", "Подтвержденный черновик нельзя изменить.");
    const byId = new Map(request.lines.map((line) => [line.lineId, line]));
    if (byId.size !== draft.lines.length || draft.lines.some((line) => !byId.has(line.lineId))) {
      throw new ApiError("VALIDATION_ERROR", "Передайте каждую строку чека один раз.");
    }
    const updated = draft.lines.map((current) => {
      const review = byId.get(current.lineId)!;
      if (review.productId !== null && review.newProduct !== null) {
        throw new ApiError("VALIDATION_ERROR", "Выберите существующий или новый товар.");
      }
      if (review.productId !== null) productFor(review.productId);
      if (review.newProduct !== null) validateReceiptDefinition(review.newProduct.name);
      if (review.quantity !== null) validateQuantity(review.quantity);
      validatePrice(review.price);
      return { ...current, ...review };
    });
    draft.purchaseDate = request.purchaseDate;
    draft.lines = updated;
    draft.reviewSaved = true;
    persist();
    return wait(publicDraft(draft));
  },

  async confirmReceiptImportDraft(draftId: string) {
    const draft = receiptDraftOrError(draftId);
    if (draft.status === "CONFIRMED" && draft.confirmation) return wait(draft.confirmation);
    if (!draft.reviewSaved) throw new ApiError("RECEIPT_REVIEW_INCOMPLETE", "Сначала сохраните проверку черновика.");
    validateReceiptDate(draft.purchaseDate);
    const included = draft.lines.filter((line) => line.included);
    if (included.length === 0) throw new ApiError("RECEIPT_REVIEW_INCOMPLETE", "Оставьте хотя бы одну строку.");

    const definitions = new Map<string, ProductRequest>();
    const resolvedExisting = new Map<number, Product>();
    for (const line of included) {
      if (line.quantity === null || line.productId === null && line.newProduct === null || line.productId !== null && line.newProduct !== null) {
        throw new ApiError("RECEIPT_REVIEW_INCOMPLETE", "Заполните товар и количество для каждой строки.");
      }
      validateQuantity(line.quantity);
      validatePrice(line.price);
      if (line.productId !== null) {
        resolvedExisting.set(line.productId, productFor(line.productId));
      } else if (line.newProduct) {
        const name = validateReceiptDefinition(line.newProduct.name);
        const key = name.toLocaleLowerCase("ru-RU");
        const prior = definitions.get(key);
        if (prior && (prior.category !== line.newProduct.category || prior.unit !== line.newProduct.unit)) {
          throw new ApiError("RECEIPT_PRODUCT_DEFINITION_CONFLICT", "Для одного нового товара указаны разные категория или единица.");
        }
        if (store.products.some((product) => normalizeName(product.name).toLocaleLowerCase("ru-RU") === normalizeName(name).toLocaleLowerCase("ru-RU"))) {
          throw new ApiError("PRODUCT_ALREADY_EXISTS", "Товар с таким названием уже есть в каталоге.");
        }
        definitions.set(key, { ...line.newProduct, name });
      }
    }

    const newProducts = new Map<string, Product>();
    for (const [key, definition] of definitions) {
      const product: Product = { ...definition, id: store.nextProductId, createdAt: localDateTime() };
      store.nextProductId += 1;
      store.products.push(product);
      newProducts.set(key, product);
    }
    const purchases = included.map((line) => {
      const product = line.productId !== null
        ? resolvedExisting.get(line.productId)!
        : newProducts.get(normalizeName(line.newProduct!.name).toLocaleLowerCase("ru-RU"))!;
      return purchaseFor({
        productId: product.id,
        purchaseDate: draft.purchaseDate!,
        quantity: line.quantity!,
        price: line.price,
      });
    });
    const confirmation: ReceiptConfirmation = {
      draftId,
      confirmedAt: offsetDateTime(0),
      purchases,
    };
    draft.status = "CONFIRMED";
    draft.confirmedAt = confirmation.confirmedAt;
    draft.expiresAt = offsetDateTime(30);
    draft.confirmation = confirmation;
    persist();
    return wait(confirmation);
  },

  async addPredictionToShoppingList(productId: number) {
    const existing = store.shoppingItems.find((item) => item.productId === productId && !item.purchased);
    if (existing) return wait(existing);
    const prediction = predictionFor(productId);
    if (prediction.status !== "AVAILABLE") {
      throw new ApiError("INSUFFICIENT_HISTORY", prediction.reason);
    }
    return wait(createShoppingItem({ productId, quantity: prediction.suggestedQuantity }));
  },

  async createShoppingItem(request: ShoppingItemRequest) {
    return wait(createShoppingItem(request));
  },

  async updateShoppingQuantity(id: number, request: ShoppingQuantityRequest) {
    const item = store.shoppingItems.find((candidate) => candidate.id === id);
    if (!item) throw notFound("SHOPPING_ITEM_NOT_FOUND", "Позиция не найдена.");
    if (item.purchased) throw new ApiError("ITEM_ALREADY_COMPLETED", "Позиция уже завершена.");
    validateQuantity(request.quantity);
    item.quantity = request.quantity;
    persist();
    return wait(undefined);
  },

  async deleteShoppingItem(id: number) {
    const index = store.shoppingItems.findIndex((item) => item.id === id);
    if (index < 0) throw notFound("SHOPPING_ITEM_NOT_FOUND", "Позиция не найдена.");
    store.shoppingItems.splice(index, 1);
    persist();
    return wait(undefined);
  },

  async completeShoppingItem(id: number, request: CompleteShoppingRequest) {
    const item = store.shoppingItems.find((candidate) => candidate.id === id);
    if (!item) throw notFound("SHOPPING_ITEM_NOT_FOUND", "Позиция не найдена.");
    if (item.purchased) {
      if (item.purchaseId === null) throw new ApiError("LEGACY_COMPLETED_ITEM", "У завершённой позиции нет связанной покупки.");
      const savedPurchase = store.purchases.find((purchase) => purchase.id === item.purchaseId);
      if (!savedPurchase) throw new ApiError("LEGACY_COMPLETED_ITEM", "Связанная покупка не найдена.");
      return wait({ item: item as CompletedShopping["item"], purchase: savedPurchase });
    }
    validateQuantity(request.quantity);
    validatePrice(request.price);
    if (request.purchaseDate > today()) {
      throw new ApiError("VALIDATION_ERROR", "Проверьте введённые данные.", {
        purchaseDate: ["Дата покупки не может быть в будущем."],
      });
    }
    const purchase = purchaseFor({
      productId: item.productId,
      purchaseDate: request.purchaseDate,
      quantity: request.quantity,
      price: request.price,
    });
    item.purchased = true;
    item.purchaseId = purchase.id;
    persist();
    return wait({ item: item as CompletedShopping["item"], purchase });
  },
};
