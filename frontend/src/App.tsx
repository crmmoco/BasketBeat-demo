import { useCallback, useEffect, useMemo, useRef, useState, type FormEvent, type ReactNode } from "react";
import {
  Archive,
  ArrowDownToLine,
  CalendarDays,
  Check,
  CheckCircle2,
  ChevronDown,
  CircleHelp,
  Clock3,
  FileImage,
  History,
  ListChecks,
  LoaderCircle,
  Plus,
  Search,
  ShoppingBasket,
  Trash2,
  Wifi,
  WifiOff,
  X,
} from "lucide-react";
import { api, apiMode } from "./api";
import { ApiError, isApiError, userMessage } from "./api/errors";
import { readOfflineSnapshot, saveOfflineSnapshot, type OfflineSnapshot } from "./offline/snapshot";
import type {
  CompleteShoppingRequest,
  AvailablePrediction,
  Product,
  ProductCategory,
  ProductRequest,
  ProductUnit,
  Purchase,
  PurchaseRequest,
  Prediction,
  ReceiptConfirmation,
  ReceiptImportDraft,
  ReceiptImportReviewRequest,
  ShoppingItem,
  ShoppingItemRequest,
} from "./api/types";
import { Dialog } from "./components/Dialog";
import { ReceiptImportScreen } from "./components/ReceiptImportScreen";
import {
  categoryOptions,
  categoryLabels,
  formatDate,
  formatPrice,
  formatQuantity,
  russianCount,
  todayMoscow,
  unitLabels,
  unitOptions,
} from "./lib/format";

type PageId = "list" | "history" | "products";
type Feedback = { kind: "success" | "error"; message: string };

const navigation: { id: PageId; label: string; icon: typeof ListChecks }[] = [
  { id: "list", label: "Список покупок", icon: ListChecks },
  { id: "history", label: "История", icon: History },
  { id: "products", label: "Каталог", icon: Archive },
];

function parseDecimal(value: string): number | null {
  const normalized = value.trim().replace(",", ".");
  if (!normalized || !/^(?:\d+\.?\d*|\.\d+)$/.test(normalized)) return null;
  const parsed = Number(normalized);
  return Number.isFinite(parsed) ? parsed : null;
}

function fieldError(error: unknown, name: string): string | undefined {
  if (!isApiError(error)) return undefined;
  return error.fieldErrors[name]?.[0];
}

function retryHint(error: unknown, safeToRepeat = false): string | undefined {
  if (!isApiError(error) || !error.isNetworkError) return undefined;
  return safeToRepeat
    ? "Если первый запрос уже прошёл, повтор вернёт ту же покупку без дубликата."
    : "Сервер мог принять запрос. Перед повтором проверьте, не появилась ли запись.";
}

function Logo() {
  return (
    <div className="brand-lockup" aria-label="BasketBeat">
      <span className="brand-mark" aria-hidden="true">
        <img src="/icons/basketbeat-logo-transparent.png" alt="" />
      </span>
      <span className="brand-name">basket<span>beat</span></span>
    </div>
  );
}

function Navigation({ page, onNavigate, shoppingCount }: { page: PageId; onNavigate: (id: PageId) => void; shoppingCount: number }) {
  return (
    <nav aria-label="Основная навигация" className="primary-nav">
      {navigation.map((item) => {
        const Icon = item.icon;
        const selected = page === item.id;
        return (
          <button
            aria-current={selected ? "page" : undefined}
            className={"nav-item" + (selected ? " nav-item-selected" : "")}
            key={item.id}
            onClick={() => onNavigate(item.id)}
            type="button"
          >
            <Icon aria-hidden="true" size={19} strokeWidth={selected ? 2.1 : 1.8} />
            <span>{item.label}</span>
            {item.id === "list" && shoppingCount > 0 ? <span className="nav-count">{shoppingCount}</span> : null}
          </button>
        );
      })}
    </nav>
  );
}

function PageHeading({ eyebrow, title, description, action }: { eyebrow: string; title: string; description: string; action?: ReactNode }) {
  return (
    <div className="page-heading">
      <div className="heading-copy">
        <p className="eyebrow">{eyebrow}</p>
        <h1>{title}</h1>
        <p className="page-description">{description}</p>
      </div>
      {action ? <div className="heading-action">{action}</div> : null}
    </div>
  );
}

function LoadingRows({ label }: { label: string }) {
  return (
    <div aria-label={label} className="loading-state" role="status">
      <LoaderCircle aria-hidden="true" className="spin" size={19} />
      <span>{label}</span>
    </div>
  );
}

function OfflineStatus({
  online,
  hasSavedCopy,
  lastSyncedAt,
  storageError,
  shellReady,
  shellUnavailable,
  onRetry,
}: {
  online: boolean;
  hasSavedCopy: boolean;
  lastSyncedAt: string | null;
  storageError: boolean;
  shellReady: boolean;
  shellUnavailable: boolean;
  onRetry: () => void;
}) {
  const syncLabel = lastSyncedAt
    ? `Последняя синхронизация: ${new Intl.DateTimeFormat("ru-RU", { dateStyle: "medium", timeStyle: "short" }).format(new Date(lastSyncedAt))}`
    : "После загрузки демоданных здесь появится время обновления.";
  const storageMessage = hasSavedCopy
    ? `${syncLabel}. Последняя офлайн-копия доступна, но новые данные сохранить не удалось.`
    : "Проверьте доступность хранилища браузера. Данные пока не сохранены для просмотра без сети.";
  const shellMessage = hasSavedCopy
    ? `${syncLabel}. Пока service worker не завершил подготовку, не закрывайте страницу перед работой без сети.`
    : "Service worker кэширует приложение. Данные появятся после синхронизации с сервером.";
  let statusTitle: string;
  let statusDetail: string;
  if (storageError) {
    statusTitle = "Не удалось сохранить офлайн-копию";
    statusDetail = storageMessage;
  } else if (shellUnavailable) {
    statusTitle = "Не удалось подготовить офлайн-запуск";
    statusDetail = "Проверьте поддержку service worker и защищённый контекст, затем перезагрузите страницу.";
  } else if (!shellReady && hasSavedCopy) {
    statusTitle = "Подготавливаем приложение к офлайн-режиму…";
    statusDetail = shellMessage;
  } else if (hasSavedCopy) {
    statusTitle = online ? "Каталог, история и список сохранены на устройстве" : "Офлайн — доступны сохранённые данные";
    statusDetail = `${syncLabel}${online ? " · Демонстрационные данные обновляются локально." : " · Изменения без сети пока недоступны."}`;
  } else if (online) {
    statusTitle = "Подготавливаем офлайн-копию…";
    statusDetail = "Сохраняем каталог, историю и список после ответа сервера.";
  } else {
    statusTitle = "Нет сохранённой копии на устройстве";
    statusDetail = "Подключитесь к интернету, чтобы загрузить данные для офлайн-просмотра.";
  }

  return (
    <div aria-live="polite" className={online ? "offline-status" : "offline-status offline-status-disconnected"} role="status">
      <span aria-hidden="true" className="offline-status-icon">{online ? <Wifi size={18} /> : <WifiOff size={18} />}</span>
      <div className="offline-status-copy">
        <strong>{statusTitle}</strong>
        <span>{statusDetail}</span>
      </div>
      {!online ? <button className="offline-retry" onClick={onRetry} type="button">Проверить соединение</button> : null}
    </div>
  );
}

function EmptyState({ icon: Icon, title, detail, action }: { icon: typeof ShoppingBasket; title: string; detail: string; action?: React.ReactNode }) {
  return (
    <div className="empty-state">
      <span className="empty-icon"><Icon aria-hidden="true" size={22} /></span>
      <h3>{title}</h3>
      <p>{detail}</p>
      {action ? <div className="empty-action">{action}</div> : null}
    </div>
  );
}

function ErrorNote({ error, onRetry }: { error: unknown; onRetry?: () => void }) {
  return (
    <div className="error-note" role="alert">
      <span>{userMessage(error)}</span>
      {retryHint(error) ? <span className="error-hint">{retryHint(error)}</span> : null}
      {onRetry ? <button className="text-button" onClick={onRetry} type="button">Обновить данные</button> : null}
    </div>
  );
}

function ProductPage({
  products,
  loading,
  online,
  onCreate,
  insightsRevision,
}: {
  products: Product[];
  loading: boolean;
  online: boolean;
  onCreate: (request: ProductRequest) => Promise<Product>;
  insightsRevision: number;
}) {
  const [query, setQuery] = useState("");
  const [categoryFilter, setCategoryFilter] = useState<ProductCategory | "ALL">("ALL");
  const [results, setResults] = useState<Product[]>(products);
  const [searching, setSearching] = useState(false);
  const [searchError, setSearchError] = useState<unknown>(null);
  const [createOpen, setCreateOpen] = useState(false);
  const [predictionProduct, setPredictionProduct] = useState<Product | null>(null);

  useEffect(() => {
    if (!query.trim() || !online) {
      const normalizedQuery = query.trim().toLocaleLowerCase("ru-RU");
      setResults(normalizedQuery ? products.filter((product) => product.name.toLocaleLowerCase("ru-RU").includes(normalizedQuery)) : products);
      setSearchError(null);
      setSearching(false);
      return;
    }
    let cancelled = false;
    const timer = window.setTimeout(() => {
      setSearching(true);
      void api.searchProducts(query.trim())
        .then((matches) => {
          if (!cancelled) {
            setResults(matches);
            setSearchError(null);
          }
        })
        .catch((error: unknown) => {
          if (!cancelled) setSearchError(error);
        })
        .finally(() => {
          if (!cancelled) setSearching(false);
        });
    }, 220);
    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [query, products, online]);

  const visibleProducts = categoryFilter === "ALL"
    ? results
    : results.filter((product) => product.category === categoryFilter);
  const availableCategories = categoryOptions.filter(([category]) =>
    results.some((product) => product.category === category) || categoryFilter === category,
  );
  const clearFilters = () => {
    setQuery("");
    setCategoryFilter("ALL");
  };

  return (
    <section>
      <PageHeading
        action={
          <button className="button button-primary" disabled={!online} onClick={() => setCreateOpen(true)} type="button">
            <Plus size={18} aria-hidden="true" /> Новый товар
          </button>
        }
        description="Сохраняйте названия и единицы измерения, чтобы добавлять продукты в список за пару касаний."
        eyebrow="Всё для ваших покупок"
        title="Каталог"
      />

      <section aria-label="Категории каталога" className="category-browser">
        <div className="category-browser-heading">
          <h2>Категории</h2>
          <span>{russianCount(results.length, ["товар", "товара", "товаров"])}</span>
        </div>
        <div className="category-filters" role="group" aria-label="Фильтр товаров по категории">
          <button aria-pressed={categoryFilter === "ALL"} className={categoryFilter === "ALL" ? "category-filter category-filter-selected" : "category-filter"} onClick={() => setCategoryFilter("ALL")} type="button">
            <span>Все</span><span className="category-filter-count">{results.length}</span>
          </button>
          {availableCategories.map(([category, label]) => {
            const count = results.filter((product) => product.category === category).length;
            const selected = categoryFilter === category;
            return (
              <button aria-pressed={selected} className={selected ? "category-filter category-filter-selected" : "category-filter"} key={category} onClick={() => setCategoryFilter(category)} type="button">
                <span>{label}</span><span className="category-filter-count">{count}</span>
              </button>
            );
          })}
        </div>
      </section>

      <div className="toolbar-row">
        <label className="search-control">
          <Search aria-hidden="true" size={18} />
          <span className="visually-hidden">Поиск по каталогу</span>
          <input
            autoComplete="off"
            onChange={(event) => setQuery(event.target.value)}
            placeholder="Найти продукт…"
            type="search"
            value={query}
          />
          {query ? <button aria-label="Очистить поиск" className="search-clear" onClick={() => setQuery("")} type="button"><X size={16} /></button> : null}
        </label>
        <span className="result-count">Показано {russianCount(visibleProducts.length, ["товар", "товара", "товаров"])}</span>
      </div>

      {searchError ? <ErrorNote error={searchError} /> : null}
      {loading || searching ? <LoadingRows label="Загружаем каталог…" /> : visibleProducts.length === 0 ? (
        <EmptyState
          action={query || categoryFilter !== "ALL" ? <button className="button button-secondary" onClick={clearFilters} type="button">Сбросить фильтры</button> : <button className="button button-primary" disabled={!online} onClick={() => setCreateOpen(true)} type="button">Добавить первый товар</button>}
          detail={query || categoryFilter !== "ALL" ? "Измените поиск или выберите другую категорию." : "Добавьте продукты, которые покупаете регулярно."}
          icon={Archive}
          title={query || categoryFilter !== "ALL" ? "Товаров не нашлось" : "Каталог пока пуст"}
        />
      ) : (
        <ul className="product-grid">
          {visibleProducts.map((product) => (
            <li className="product-card" key={product.id}>
              <div className="product-card-top">
                <span className="product-glyph" aria-hidden="true">{product.name.trim().slice(0, 1).toLocaleUpperCase("ru-RU")}</span>
                <span className="product-category-tag">{categoryLabels[product.category]}</span>
              </div>
              <span className="product-name">{product.name}</span>
              <div className="product-card-footer">
                <span className="unit-pill">{unitLabels[product.unit]}</span>
                <button className="text-button product-prediction-button" onClick={() => setPredictionProduct(product)} type="button">
                  <CalendarDays aria-hidden="true" size={15} /> Прогноз
                </button>
              </div>
            </li>
          ))}
        </ul>
      )}

      {createOpen ? <ProductDialog canWrite={online} onClose={() => setCreateOpen(false)} onCreate={onCreate} /> : null}
      {predictionProduct ? <PredictionDialog insightsRevision={insightsRevision} online={online} onClose={() => setPredictionProduct(null)} product={predictionProduct} /> : null}
    </section>
  );
}

function PredictionDialog({
  product,
  insightsRevision,
  online,
  onClose,
}: {
  product: Product;
  insightsRevision: number;
  online: boolean;
  onClose: () => void;
}) {
  const [prediction, setPrediction] = useState<Prediction | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<unknown>(null);
  const [retryKey, setRetryKey] = useState(0);

  useEffect(() => {
    let cancelled = false;
    setPrediction(null);
    setError(null);
    setLoading(online);
    if (!online) return () => { cancelled = true; };
    void api.getPrediction(product.id)
      .then((result) => {
        if (!cancelled) setPrediction(result);
      })
      .catch((requestError: unknown) => {
        if (!cancelled) setError(requestError);
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => { cancelled = true; };
  }, [product.id, insightsRevision, retryKey, online]);

  const retry = () => setRetryKey((value) => value + 1);
  return (
    <Dialog description={online ? "Оценка рассчитывается сервером по истории покупок." : "Прогнозы доступны после подключения к сети."} onClose={onClose} title={`Прогноз: ${product.name}`}>
      {!online ? (
        <div className="prediction-offline" role="status">
          <WifiOff aria-hidden="true" size={20} />
          <div><strong>Прогноз сейчас недоступен</strong><p>Он рассчитывается сервером и появится после подключения к интернету.</p></div>
        </div>
      ) : loading ? <LoadingRows label="Загружаем прогноз…" /> : error ? <ErrorNote error={error} onRetry={retry} /> : prediction?.status === "INSUFFICIENT_HISTORY" ? (
        <div className="prediction-insufficient" role="status">
          <span className="prediction-state-icon"><CircleHelp aria-hidden="true" size={20} /></span>
          <div>
            <h3>Пока недостаточно данных</h3>
            <p>{prediction.reason}</p>
          </div>
        </div>
      ) : prediction?.status === "AVAILABLE" ? (
        <div className="prediction-detail">
          <div className="prediction-facts">
            <div className="prediction-fact">
              <span>Ожидаемая дата</span>
              <strong>{formatDate(prediction.predictedDate)}</strong>
            </div>
            <div className="prediction-fact">
              <span>Рекомендуемое количество</span>
              <strong>{formatQuantity(prediction.suggestedQuantity)} {unitLabels[product.unit]}</strong>
            </div>
          </div>
          <p className="prediction-reason">{prediction.reason}</p>
        </div>
      ) : null}
      <div className="form-actions prediction-dialog-actions">
        <button className="button button-secondary" onClick={onClose} type="button">Закрыть</button>
      </div>
    </Dialog>
  );
}

function ProductDialog({ canWrite, onClose, onCreate }: { canWrite: boolean; onClose: () => void; onCreate: (request: ProductRequest) => Promise<Product> }) {
  const [name, setName] = useState("");
  const [category, setCategory] = useState<ProductCategory>("OTHER");
  const [unit, setUnit] = useState<ProductUnit>("PIECE");
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<unknown>(null);

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setPending(true);
    setError(null);
    try {
      await onCreate({ name, category, unit });
      onClose();
    } catch (requestError) {
      setError(requestError);
    } finally {
      setPending(false);
    }
  }

  return (
    <Dialog description="Название, категория и единица измерения помогут быстрее собрать список." onClose={onClose} title="Новый товар">
      <form className="form-stack" onSubmit={submit}>
        <label className="field">
          <span>Название</span>
          <input aria-describedby={fieldError(error, "name") ? "product-name-error" : undefined} aria-invalid={Boolean(fieldError(error, "name"))} autoComplete="off" autoFocus disabled={!canWrite} maxLength={255} onChange={(event) => { setName(event.target.value); setError(null); }} placeholder="Например, овсяное молоко" required value={name} />
          {fieldError(error, "name") ? <span className="field-error" id="product-name-error" role="alert">{fieldError(error, "name")}</span> : null}
        </label>
        <div className="field-pair">
          <label className="field">
            <span>Категория</span>
            <select disabled={!canWrite} onChange={(event) => setCategory(event.target.value as ProductCategory)} value={category}>
              {categoryOptions.map(([value, label]) => <option key={value} value={value}>{label}</option>)}
            </select>
          </label>
          <label className="field">
            <span>Единица</span>
            <select disabled={!canWrite} onChange={(event) => setUnit(event.target.value as ProductUnit)} value={unit}>
              {unitOptions.map(([value, label]) => <option key={value} value={value}>{label}</option>)}
            </select>
          </label>
        </div>
        {error ? <FormError error={error} /> : null}
        <div className="form-actions">
          <button className="button button-secondary" onClick={onClose} type="button">Отмена</button>
          <button className="button button-primary" disabled={pending || !canWrite} type="submit">
            {pending ? <LoaderCircle className="spin" size={17} /> : <Plus size={17} />}
            {pending ? "Сохраняем…" : "Добавить товар"}
          </button>
        </div>
      </form>
    </Dialog>
  );
}

function ShoppingPage({
  products,
  items,
  loading,
  online,
  insightsRevision,
  onCreate,
  onAddPrediction,
  onUpdateQuantity,
  onDelete,
  onComplete,
  onGoToCatalog,
}: {
  products: Product[];
  items: ShoppingItem[];
  loading: boolean;
  online: boolean;
  insightsRevision: number;
  onCreate: (request: ShoppingItemRequest) => Promise<ShoppingItem>;
  onAddPrediction: (productId: number) => Promise<ShoppingItem>;
  onUpdateQuantity: (id: number, quantity: number) => Promise<void>;
  onDelete: (id: number) => Promise<void>;
  onComplete: (id: number, request: CompleteShoppingRequest) => Promise<unknown>;
  onGoToCatalog: () => void;
}) {
  const [productId, setProductId] = useState(products[0]?.id ?? 0);
  const [addQuantity, setAddQuantity] = useState("1");
  const [addPending, setAddPending] = useState(false);
  const [addError, setAddError] = useState<unknown>(null);
  const [rowError, setRowError] = useState<unknown>(null);
  const [pendingId, setPendingId] = useState<number | null>(null);
  const [quantityDrafts, setQuantityDrafts] = useState<Record<number, string>>({});
  const [completeItem, setCompleteItem] = useState<ShoppingItem | null>(null);
  const [deleteItem, setDeleteItem] = useState<ShoppingItem | null>(null);
  const [showFutureRecommendations, setShowFutureRecommendations] = useState(false);
  const [recommendations, setRecommendations] = useState<AvailablePrediction[]>([]);
  const [recommendationsLoading, setRecommendationsLoading] = useState(true);
  const [recommendationsError, setRecommendationsError] = useState<unknown>(null);
  const [recommendationsRetry, setRecommendationsRetry] = useState(0);
  const [pendingPredictionId, setPendingPredictionId] = useState<number | null>(null);
  const [predictionActionError, setPredictionActionError] = useState<unknown>(null);

  useEffect(() => {
    if (products.length > 0 && !products.some((product) => product.id === productId)) setProductId(products[0]!.id);
  }, [products, productId]);

  useEffect(() => {
    let cancelled = false;
    if (!online) {
      setRecommendations([]);
      setRecommendationsError(null);
      setRecommendationsLoading(false);
      return () => { cancelled = true; };
    }
    setRecommendationsLoading(true);
    setRecommendationsError(null);
    void api.getRecommendations(!showFutureRecommendations)
      .then((result) => {
        if (!cancelled) setRecommendations(result);
      })
      .catch((error: unknown) => {
        if (!cancelled) setRecommendationsError(error);
      })
      .finally(() => {
        if (!cancelled) setRecommendationsLoading(false);
      });
    return () => { cancelled = true; };
  }, [showFutureRecommendations, insightsRevision, recommendationsRetry, online]);

  const activeItems = items.filter((item) => !item.purchased);
  const completedItems = items.filter((item) => item.purchased);

  async function addItem(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const quantity = parseDecimal(addQuantity);
    if (quantity === null) {
      setAddError(new ApiError("VALIDATION_ERROR", "Проверьте введённое количество.", { quantity: ["Введите число, например 1 или 0,5."] }));
      return;
    }
    setAddPending(true);
    setAddError(null);
    try {
      await onCreate({ productId, quantity });
      setAddQuantity("1");
    } catch (error) {
      setAddError(error);
    } finally {
      setAddPending(false);
    }
  }

  async function saveQuantity(item: ShoppingItem, value: string) {
    const quantity = parseDecimal(value);
    if (quantity === null || quantity < 0.001 || quantity > 9999999.999 || !Number.isInteger(quantity * 1000)) {
      setRowError(new ApiError("VALIDATION_ERROR", "Проверьте количество.", { quantity: ["Нужно число от 0,001, не более трёх знаков после запятой."] }));
      setQuantityDrafts((drafts) => ({ ...drafts, [item.id]: formatQuantity(item.quantity) }));
      return;
    }
    if (quantity === item.quantity) return;
    setPendingId(item.id);
    setRowError(null);
    try {
      await onUpdateQuantity(item.id, quantity);
      setQuantityDrafts((drafts) => ({ ...drafts, [item.id]: formatQuantity(quantity) }));
    } catch (error) {
      setRowError(error);
    } finally {
      setPendingId(null);
    }
  }

  async function deleteConfirmedItem() {
    if (!deleteItem) return;
    setPendingId(deleteItem.id);
    setRowError(null);
    try {
      await onDelete(deleteItem.id);
      setDeleteItem(null);
    } catch (error) {
      setRowError(error);
    } finally {
      setPendingId(null);
    }
  }

  async function addRecommendedItem(productId: number) {
    setPendingPredictionId(productId);
    setPredictionActionError(null);
    try {
      await onAddPrediction(productId);
    } catch (error) {
      setPredictionActionError(error);
    } finally {
      setPendingPredictionId(null);
    }
  }

  return (
    <section>
      <PageHeading
        description="Соберите список заранее, а после магазина сохраните фактическое количество и общую стоимость."
        eyebrow="На сегодня"
        title="Список покупок"
      />

      <div aria-label="Сводка активного списка" className="shopping-summary">
        <div className="summary-message">
          <span className="summary-basket-mark"><ShoppingBasket aria-hidden="true" size={24} /></span>
          <div>
            <p className="summary-eyebrow">На сегодня</p>
            <h2>{activeItems.length > 0 ? "Список готов к покупке" : completedItems.length > 0 ? "Покупки отмечены" : "Список пока пуст"}</h2>
            <p>{activeItems.length > 0 ? "Отмечайте товары по ходу покупок — факт сохранится в истории." : completedItems.length > 0 ? "Все активные позиции завершены и сохранены в истории." : "Добавьте товары, которые хотите купить."}</p>
          </div>
        </div>
        <div className="summary-count" aria-label={`${activeItems.length} активных позиций`}>
          <strong>{activeItems.length}</strong>
          <span>{russianCount(activeItems.length, ["активная позиция", "активные позиции", "активных позиций"])}</span>
        </div>
        {completedItems.length > 0 ? (
          <div className="summary-completed"><CheckCircle2 aria-hidden="true" size={16} /> {completedItems.length} куплено</div>
        ) : null}
      </div>

      <section aria-labelledby="recommendations-title" className="recommendations-section">
        <div className="recommendations-heading">
          <div className="section-intro compact-intro">
            <div>
              <p className="eyebrow">По истории покупок</p>
              <h2 id="recommendations-title">Возможно, пора купить</h2>
            </div>
          </div>
          <button
            aria-pressed={showFutureRecommendations}
            className={showFutureRecommendations ? "recommendations-toggle recommendations-toggle-selected" : "recommendations-toggle"}
            disabled={!online}
            onClick={() => setShowFutureRecommendations((value) => !value)}
            type="button"
          >
            {showFutureRecommendations ? "Включая будущие" : "Только актуальные"}
          </button>
        </div>
        <p className="recommendations-description">Оценка основана на ваших покупках и может не учитывать остатки дома.</p>
        {!online ? (
          <div className="recommendations-offline" role="status">
            <WifiOff aria-hidden="true" size={18} />
            <span>Рекомендации рассчитываются сервером и недоступны без сети. Подключитесь к интернету, чтобы загрузить актуальные данные.</span>
          </div>
        ) : null}
        {online && recommendationsError ? <ErrorNote error={recommendationsError} onRetry={() => setRecommendationsRetry((value) => value + 1)} /> : null}
        {predictionActionError ? <ErrorNote error={predictionActionError} /> : null}
        {online && recommendationsLoading ? <LoadingRows label="Загружаем рекомендации…" /> : null}
        {online && recommendationsError ? null : online && !recommendationsLoading && recommendations.length === 0 ? (
          <div className="recommendations-empty" role="status">
            <span className="recommendations-empty-icon"><Clock3 aria-hidden="true" size={19} /></span>
            <span>{showFutureRecommendations ? "По истории пока нет доступных прогнозов." : "Сейчас актуальных рекомендаций нет."}</span>
          </div>
        ) : online && !recommendationsLoading ? (
          <ul className="recommendations-list">
            {recommendations.map((recommendation) => {
              const catalogProduct = products.find((product) => product.id === recommendation.productId);
              const activeItem = activeItems.find((item) => item.productId === recommendation.productId);
              const pending = pendingPredictionId === recommendation.productId;
              return (
                <li className="recommendation-card" key={recommendation.productId}>
                  <span aria-hidden="true" className="recommendation-mark">{recommendation.productName.trim().slice(0, 1).toLocaleUpperCase("ru-RU")}</span>
                  <div className="recommendation-copy">
                    <span className="recommendation-name">{recommendation.productName}</span>
                    <span className="recommendation-meta">
                      <span><CalendarDays aria-hidden="true" size={14} /> {formatDate(recommendation.predictedDate)}</span>
                      <span>Рекомендуемое количество: {formatQuantity(recommendation.suggestedQuantity)}{catalogProduct ? ` ${unitLabels[catalogProduct.unit]}` : ""}</span>
                    </span>
                    <p className="recommendation-reason">{recommendation.reason}</p>
                    {activeItem ? <span className="recommendation-existing-quantity">В списке: план {formatQuantity(activeItem.quantity)}{catalogProduct ? ` ${unitLabels[catalogProduct.unit]}` : ""}</span> : null}
                  </div>
                  <button
                    className={activeItem ? "button button-secondary recommendation-add recommendation-added" : "button button-primary recommendation-add"}
                    disabled={Boolean(activeItem) || pending || !online}
                    onClick={() => void addRecommendedItem(recommendation.productId)}
                    type="button"
                  >
                    {pending ? <LoaderCircle aria-hidden="true" className="spin" size={17} /> : activeItem ? <Check aria-hidden="true" size={17} /> : <Plus aria-hidden="true" size={17} />}
                    {pending ? "Добавляем…" : activeItem ? "В списке" : "В список"}
                  </button>
                </li>
              );
            })}
          </ul>
          ) : null}
      </section>

      <section aria-labelledby="quick-add-title" className="quick-add-section">
        <div className="section-intro">
          <div>
            <p className="eyebrow">Быстрое действие</p>
            <h2 id="quick-add-title">Добавить в список</h2>
          </div>
          <span className="section-index">01 / 03</span>
        </div>
        {products.length === 0 ? (
          <div className="inline-empty">
            <p>Сначала добавьте продукт в каталог.</p>
            <button className="text-button" onClick={onGoToCatalog} type="button">Открыть каталог <span aria-hidden="true">→</span></button>
          </div>
        ) : (
          <form className="quick-add-form" onSubmit={addItem}>
            <label className="field quick-product-field">
              <span>Продукт</span>
              <select disabled={!online} onChange={(event) => setProductId(Number(event.target.value))} value={productId}>
                {products.map((product) => <option key={product.id} value={product.id}>{product.name} · {unitLabels[product.unit]}</option>)}
              </select>
            </label>
            <label className="field quick-quantity-field">
              <span>Количество</span>
              <input aria-describedby={fieldError(addError, "quantity") ? "add-quantity-error" : undefined} aria-invalid={Boolean(fieldError(addError, "quantity"))} disabled={!online} inputMode="decimal" onChange={(event) => { setAddQuantity(event.target.value); setAddError(null); }} placeholder="1" value={addQuantity} />
            </label>
            <button className="button button-primary quick-add-button" disabled={addPending || !online} type="submit">
              {addPending ? <LoaderCircle className="spin" size={18} /> : <Plus size={18} />}
              {addPending ? "Добавляем…" : "Добавить"}
            </button>
          </form>
        )}
        {fieldError(addError, "quantity") ? <p className="field-error inline-field-error" id="add-quantity-error" role="alert">{fieldError(addError, "quantity")}</p> : null}
        {addError ? <FormError error={addError} /> : null}
      </section>

      {rowError ? <ErrorNote error={rowError} /> : null}

      <section aria-labelledby="active-list-title" className="shopping-section">
        <div className="section-heading-row">
          <div className="section-intro compact-intro">
            <div>
              <p className="eyebrow">В магазине</p>
              <h2 id="active-list-title">Купить <span className="heading-count">{activeItems.length}</span></h2>
            </div>
          </div>
          <span className="list-helper"><CircleHelp aria-hidden="true" size={16} /> Нажмите на круг, чтобы записать покупку</span>
        </div>

        {loading ? <LoadingRows label="Загружаем список…" /> : activeItems.length === 0 ? (
          <EmptyState
            action={<button className="button button-secondary" onClick={onGoToCatalog} type="button">Перейти в каталог</button>}
            detail="Добавьте товар вручную или сначала пополните каталог."
            icon={ShoppingBasket}
            title="Пока всё куплено"
          />
        ) : (
          <ul className="shopping-list">
            {activeItems.map((item) => {
              const product = products.find((candidate) => candidate.id === item.productId);
              const draft = quantityDrafts[item.id] ?? formatQuantity(item.quantity);
              const pending = pendingId === item.id;
              return (
                <li className="shopping-row" key={item.id}>
                  <button className="completion-button" disabled={pending || !online} onClick={() => { setRowError(null); setCompleteItem(item); }} type="button" aria-label={"Записать покупку: " + item.productName}>
                    <span className="completion-ring" aria-hidden="true"><Check size={14} /></span>
                  </button>
                  <div className="shopping-row-copy">
                    <span className="shopping-name">{item.productName}</span>
                    <span className="shopping-meta">
                      <span className="shopping-category-tag">{categoryLabels[product?.category ?? "OTHER"]}</span>
                      <span>Плановое количество</span>
                    </span>
                  </div>
                  <label className="quantity-control">
                    <span className="visually-hidden">Количество для {item.productName}</span>
                    <input
                      aria-label={"Плановое количество: " + item.productName}
                      disabled={pending || !online}
                      inputMode="decimal"
                      onBlur={(event) => void saveQuantity(item, event.currentTarget.value)}
                      onChange={(event) => setQuantityDrafts((drafts) => ({ ...drafts, [item.id]: event.target.value }))}
                      onKeyDown={(event) => {
                        if (event.key === "Enter") event.currentTarget.blur();
                      }}
                      value={draft}
                    />
                    <span>{unitLabels[product?.unit ?? "PIECE"]}</span>
                  </label>
                  {pending ? <LoaderCircle aria-label="Сохраняем" className="spin row-loader" size={18} /> : (
                    <button className="icon-button row-delete" disabled={!online} onClick={() => { setRowError(null); setDeleteItem(item); }} type="button" aria-label={"Удалить из списка: " + item.productName}>
                      <Trash2 aria-hidden="true" size={18} />
                    </button>
                  )}
                </li>
              );
            })}
          </ul>
        )}
      </section>

      {completedItems.length > 0 ? (
        <details className="completed-section">
          <summary>
            <span className="completed-summary-icon"><CheckCircle2 aria-hidden="true" size={18} /></span>
            <span>Куплено</span>
            <span className="heading-count">{completedItems.length}</span>
            <ChevronDown aria-hidden="true" className="details-chevron" size={18} />
          </summary>
          <ul className="shopping-list completed-list">
            {completedItems.map((item) => {
              const product = products.find((candidate) => candidate.id === item.productId);
              return (
                <li className="shopping-row completed-row" key={item.id}>
                  <span className="completed-check"><Check aria-hidden="true" size={14} /></span>
                  <div className="shopping-row-copy">
                    <span className="shopping-name">{item.productName}</span>
                    <span className="shopping-meta">План: {formatQuantity(item.quantity)} {unitLabels[product?.unit ?? "PIECE"]}</span>
                  </div>
                  <span className="completed-label">Добавлено в историю</span>
                  <button className="icon-button row-delete" disabled={!online} onClick={() => { setRowError(null); setDeleteItem(item); }} type="button" aria-label={"Убрать завершённую позицию: " + item.productName}>
                    <Trash2 aria-hidden="true" size={18} />
                  </button>
                </li>
              );
            })}
          </ul>
        </details>
      ) : null}

      {completeItem ? (
        <CompleteDialog
        item={completeItem}
          canWrite={online}
          unit={unitLabels[products.find((product) => product.id === completeItem.productId)?.unit ?? "PIECE"]}
          onClose={() => setCompleteItem(null)}
          onComplete={async (request) => {
            await onComplete(completeItem.id, request);
            setCompleteItem(null);
          }}
        />
      ) : null}

      {deleteItem ? (
        <Dialog onClose={() => setDeleteItem(null)} title="Убрать из списка?">
          <p className="dialog-copy">{deleteItem.productName} будет удалён из списка. Запись в истории покупок останется.</p>
          <div className="form-actions">
            <button className="button button-secondary" onClick={() => setDeleteItem(null)} type="button">Отмена</button>
            <button className="button button-danger" disabled={pendingId === deleteItem.id || !online} onClick={() => void deleteConfirmedItem()} type="button">
              {pendingId === deleteItem.id ? <LoaderCircle className="spin" size={17} /> : <Trash2 size={17} />}
              Удалить позицию
            </button>
          </div>
          {rowError ? <FormError error={rowError} /> : null}
        </Dialog>
      ) : null}
    </section>
  );
}

function CompleteDialog({
  item,
  unit,
  canWrite,
  onClose,
  onComplete,
}: {
  item: ShoppingItem;
  unit: string;
  canWrite: boolean;
  onClose: () => void;
  onComplete: (request: CompleteShoppingRequest) => Promise<void>;
}) {
  const [purchaseDate, setPurchaseDate] = useState(todayMoscow());
  const [quantity, setQuantity] = useState(formatQuantity(item.quantity));
  const [price, setPrice] = useState("");
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<unknown>(null);

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const actualQuantity = parseDecimal(quantity);
    const total = price.trim() ? parseDecimal(price) : undefined;
    if (actualQuantity === null) {
      setError(new ApiError("VALIDATION_ERROR", "Проверьте фактическое количество.", { quantity: ["Введите количество, например 1 или 0,5."] }));
      return;
    }
    if (price.trim() && total === null) {
      setError(new ApiError("VALIDATION_ERROR", "Проверьте общую стоимость.", { price: ["Введите сумму, например 180,50."] }));
      return;
    }
    setPending(true);
    setError(null);
    try {
      await onComplete({ purchaseDate, quantity: actualQuantity, price: total });
    } catch (requestError) {
      setError(requestError);
    } finally {
      setPending(false);
    }
  }

  return (
    <Dialog description="Сохраним покупку в истории и закроем позицию в списке." onClose={onClose} title="Записать покупку">
      <form className="form-stack" onSubmit={submit}>
        <div className="completed-product-preview">
          <span className="completed-check"><Check aria-hidden="true" size={14} /></span>
          <span>{item.productName}</span>
          <span className="preview-unit">План · {formatQuantity(item.quantity)} {unit}</span>
        </div>
        <div className="field-pair">
          <label className="field">
            <span>Дата покупки</span>
            <input disabled={!canWrite} max={todayMoscow()} onChange={(event) => setPurchaseDate(event.target.value)} required type="date" value={purchaseDate} />
            {fieldError(error, "purchaseDate") ? <span className="field-error" role="alert">{fieldError(error, "purchaseDate")}</span> : null}
          </label>
          <label className="field">
            <span>Фактическое количество</span>
            <div className="input-with-suffix">
              <input aria-invalid={Boolean(fieldError(error, "quantity"))} disabled={!canWrite} inputMode="decimal" onChange={(event) => setQuantity(event.target.value)} required value={quantity} />
              <span>{unit}</span>
            </div>
            {fieldError(error, "quantity") ? <span className="field-error" role="alert">{fieldError(error, "quantity")}</span> : null}
          </label>
        </div>
        <label className="field">
          <span>Общая стоимость покупки <span className="optional-label">необязательно</span></span>
          <div className="input-with-suffix total-input">
            <input aria-invalid={Boolean(fieldError(error, "price"))} disabled={!canWrite} inputMode="decimal" onChange={(event) => setPrice(event.target.value)} placeholder="0,00" value={price} />
            <span>сумма</span>
          </div>
          <span className="field-hint">Укажите сумму за всю позицию. Валюта не задана.</span>
          {fieldError(error, "price") ? <span className="field-error" role="alert">{fieldError(error, "price")}</span> : null}
        </label>
        {error ? <FormError error={error} safeToRepeat /> : null}
        <div className="form-actions">
          <button className="button button-secondary" onClick={onClose} type="button">Отмена</button>
          <button className="button button-primary" disabled={pending || !canWrite} type="submit">
            {pending ? <LoaderCircle className="spin" size={17} /> : <Check size={17} />}
            {pending ? "Сохраняем…" : "Сохранить покупку"}
          </button>
        </div>
      </form>
    </Dialog>
  );
}

function FormError({ error, safeToRepeat = false }: { error: unknown; safeToRepeat?: boolean }) {
  const hint = retryHint(error, safeToRepeat);
  if (isApiError(error) && Object.keys(error.fieldErrors).length > 0 && !hint) return null;
  return (
    <div className="form-error" role="alert">
      <span>{userMessage(error)}</span>
      {hint ? <span className="error-hint">{hint}</span> : null}
    </div>
  );
}

function HistoryPage({
  purchases,
  products,
  loading,
  online,
  onCreate,
  onDelete,
  onUploadReceipt,
  onLoadReceiptDraft,
  onSaveReceiptReview,
  onConfirmReceipt,
}: {
  purchases: Purchase[];
  products: Product[];
  loading: boolean;
  online: boolean;
  onCreate: (request: PurchaseRequest) => Promise<Purchase>;
  onDelete: (id: number) => Promise<void>;
  onUploadReceipt: (image: File) => Promise<ReceiptImportDraft>;
  onLoadReceiptDraft: (draftId: string) => Promise<ReceiptImportDraft>;
  onSaveReceiptReview: (draftId: string, request: ReceiptImportReviewRequest) => Promise<ReceiptImportDraft>;
  onConfirmReceipt: (draftId: string) => Promise<ReceiptConfirmation>;
}) {
  const [createOpen, setCreateOpen] = useState(false);
  const [receiptOpen, setReceiptOpen] = useState(false);
  const [purchaseToDelete, setPurchaseToDelete] = useState<Purchase | null>(null);
  const [pendingDelete, setPendingDelete] = useState(false);
  const [deleteError, setDeleteError] = useState<unknown>(null);

  const groups = useMemo(() => {
    const byDate = new Map<string, Purchase[]>();
    for (const purchase of purchases) {
      byDate.set(purchase.purchaseDate, [...(byDate.get(purchase.purchaseDate) ?? []), purchase]);
    }
    return Array.from(byDate.entries());
  }, [purchases]);

  if (receiptOpen) {
    return <ReceiptImportScreen
      onClose={() => setReceiptOpen(false)}
      onConfirm={onConfirmReceipt}
      onLoadDraft={onLoadReceiptDraft}
      onSaveReview={onSaveReceiptReview}
      onUpload={onUploadReceipt}
      online={online}
      products={products}
    />;
  }

  async function confirmDelete() {
    if (!purchaseToDelete) return;
    setPendingDelete(true);
    setDeleteError(null);
    try {
      await onDelete(purchaseToDelete.id);
      setPurchaseToDelete(null);
    } catch (error) {
      setDeleteError(error);
    } finally {
      setPendingDelete(false);
    }
  }

  return (
    <section>
      <PageHeading
        action={
          <div className="history-heading-actions">
            <button className="button button-secondary" disabled={products.length === 0 || !online} onClick={() => setCreateOpen(true)} type="button">
              <Plus size={18} aria-hidden="true" /> Добавить покупку
            </button>
            <button className="button button-primary" disabled={!online} onClick={() => setReceiptOpen(true)} type="button">
              <FileImage size={18} aria-hidden="true" /> Добавить чек
            </button>
          </div>
        }
        description="Все сохранённые покупки — с датой, количеством и общей стоимостью, если вы её указали."
        eyebrow="Что уже куплено"
        title="История"
      />

      <div className="history-overview">
        <span className="overview-icon"><Clock3 aria-hidden="true" size={18} /></span>
        <span>{purchases.length === 0 ? "Покупок пока нет" : russianCount(purchases.length, ["запись", "записи", "записей"])}</span>
        <span className="overview-separator" aria-hidden="true" />
        <span className="history-caption">Новые покупки появляются здесь автоматически после завершения списка</span>
      </div>

      {loading ? <LoadingRows label="Загружаем историю…" /> : purchases.length === 0 ? (
        <EmptyState
          action={<div className="history-empty-actions"><button className="button button-secondary" disabled={products.length === 0 || !online} onClick={() => setCreateOpen(true)} type="button">Записать покупку</button><button className="button button-primary" disabled={!online} onClick={() => setReceiptOpen(true)} type="button"><FileImage aria-hidden="true" size={17} /> Добавить чек</button></div>}
          detail={products.length > 0 ? "Добавьте покупку вручную или завершите позицию из списка." : "Добавьте продукт в каталог, чтобы записать первую покупку."}
          icon={History}
          title="История пока пустая"
        />
      ) : (
        <div className="history-groups">
          {groups.map(([date, entries]) => (
            <section aria-labelledby={"history-date-" + date} className="history-day" key={date}>
              <h2 className="history-day-heading" id={"history-date-" + date}>{formatDate(date)}</h2>
              <ul className="history-list">
                {entries.map((purchase) => {
                  const product = products.find((candidate) => candidate.id === purchase.productId);
                  const unit = product?.unit ?? "PIECE";
                  return (
                    <li className="history-row" key={purchase.id}>
                      <span className="history-product-mark" aria-hidden="true"><ArrowDownToLine size={17} /></span>
                      <div className="history-row-main">
                        <span className="history-product-name">{purchase.productName}</span>
                        <span className="history-row-meta">
                          <span className="history-category-tag">{categoryLabels[product?.category ?? "OTHER"]}</span>
                          <span>{formatQuantity(purchase.quantity)} {unitLabels[unit]}</span>
                          <span aria-hidden="true">·</span>
                          <span>{formatPrice(purchase.price)}</span>
                        </span>
                      </div>
                      <time className="history-time" dateTime={purchase.createdAt}>{purchase.createdAt.slice(11, 16)}</time>
                      <button className="icon-button row-delete" disabled={!online} onClick={() => { setDeleteError(null); setPurchaseToDelete(purchase); }} type="button" aria-label={"Удалить покупку: " + purchase.productName + ", " + formatDate(date)}>
                        <Trash2 aria-hidden="true" size={18} />
                      </button>
                    </li>
                  );
                })}
              </ul>
            </section>
          ))}
        </div>
      )}

      {createOpen ? <PurchaseDialog canWrite={online} products={products} onClose={() => setCreateOpen(false)} onCreate={onCreate} /> : null}
      {purchaseToDelete ? (
        <Dialog description="Эта запись будет удалена из истории покупок." onClose={() => { setPurchaseToDelete(null); setDeleteError(null); }} title="Удалить покупку?">
          <div className="delete-preview">
            <span className="delete-preview-product">{purchaseToDelete.productName}</span>
            <span>{formatDate(purchaseToDelete.purchaseDate)} · {formatQuantity(purchaseToDelete.quantity)} {unitLabels[products.find((product) => product.id === purchaseToDelete.productId)?.unit ?? "PIECE"]}</span>
          </div>
          {deleteError ? <FormError error={deleteError} /> : null}
          <div className="form-actions">
            <button className="button button-secondary" onClick={() => { setPurchaseToDelete(null); setDeleteError(null); }} type="button">Отмена</button>
            <button className="button button-danger" disabled={pendingDelete || !online} onClick={() => void confirmDelete()} type="button">
              {pendingDelete ? <LoaderCircle className="spin" size={17} /> : <Trash2 size={17} />}
              Удалить запись
            </button>
          </div>
        </Dialog>
      ) : null}
    </section>
  );
}

function PurchaseDialog({
  canWrite,
  products,
  onClose,
  onCreate,
}: {
  canWrite: boolean;
  products: Product[];
  onClose: () => void;
  onCreate: (request: PurchaseRequest) => Promise<Purchase>;
}) {
  const [productId, setProductId] = useState(products[0]?.id ?? 0);
  const [purchaseDate, setPurchaseDate] = useState(todayMoscow());
  const [quantity, setQuantity] = useState("1");
  const [price, setPrice] = useState("");
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<unknown>(null);

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const actualQuantity = parseDecimal(quantity);
    const total = price.trim() ? parseDecimal(price) : undefined;
    if (actualQuantity === null) {
      setError(new ApiError("VALIDATION_ERROR", "Проверьте введённое количество.", { quantity: ["Введите количество, например 1 или 0,5."] }));
      return;
    }
    if (price.trim() && total === null) {
      setError(new ApiError("VALIDATION_ERROR", "Проверьте общую стоимость.", { price: ["Введите сумму, например 180,50."] }));
      return;
    }
    setPending(true);
    setError(null);
    try {
      await onCreate({ productId, purchaseDate, quantity: actualQuantity, price: total });
      onClose();
    } catch (requestError) {
      setError(requestError);
    } finally {
      setPending(false);
    }
  }

  return (
    <Dialog description="Цена указывается за всю позицию покупки. Её можно не заполнять." onClose={onClose} title="Записать покупку">
      <form className="form-stack" onSubmit={submit}>
        <label className="field">
          <span>Продукт</span>
          <select disabled={!canWrite} onChange={(event) => setProductId(Number(event.target.value))} value={productId}>
            {products.map((product) => <option key={product.id} value={product.id}>{product.name} · {unitLabels[product.unit]}</option>)}
          </select>
        </label>
        <div className="field-pair">
          <label className="field">
            <span>Дата покупки</span>
            <input disabled={!canWrite} max={todayMoscow()} onChange={(event) => setPurchaseDate(event.target.value)} required type="date" value={purchaseDate} />
            {fieldError(error, "purchaseDate") ? <span className="field-error" role="alert">{fieldError(error, "purchaseDate")}</span> : null}
          </label>
          <label className="field">
            <span>Количество</span>
            <div className="input-with-suffix">
              <input aria-invalid={Boolean(fieldError(error, "quantity"))} disabled={!canWrite} inputMode="decimal" onChange={(event) => setQuantity(event.target.value)} required value={quantity} />
              <span>{unitLabels[products.find((product) => product.id === productId)?.unit ?? "PIECE"]}</span>
            </div>
            {fieldError(error, "quantity") ? <span className="field-error" role="alert">{fieldError(error, "quantity")}</span> : null}
          </label>
        </div>
        <label className="field">
          <span>Общая стоимость покупки <span className="optional-label">необязательно</span></span>
          <div className="input-with-suffix total-input">
            <input aria-invalid={Boolean(fieldError(error, "price"))} disabled={!canWrite} inputMode="decimal" onChange={(event) => setPrice(event.target.value)} placeholder="0,00" value={price} />
            <span>сумма</span>
          </div>
          {fieldError(error, "price") ? <span className="field-error" role="alert">{fieldError(error, "price")}</span> : null}
        </label>
        {error ? <FormError error={error} /> : null}
        <div className="form-actions">
          <button className="button button-secondary" onClick={onClose} type="button">Отмена</button>
          <button className="button button-primary" disabled={pending || !canWrite} type="submit">
            {pending ? <LoaderCircle className="spin" size={17} /> : <Plus size={17} />}
            {pending ? "Сохраняем…" : "Сохранить покупку"}
          </button>
        </div>
      </form>
    </Dialog>
  );
}

function App() {
  const [page, setPage] = useState<PageId>("list");
  const [products, setProducts] = useState<Product[]>([]);
  const [purchases, setPurchases] = useState<Purchase[]>([]);
  const [shoppingItems, setShoppingItems] = useState<ShoppingItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [online, setOnline] = useState(() => typeof navigator === "undefined" || navigator.onLine);
  const [hasSavedCopy, setHasSavedCopy] = useState(false);
  const [lastSyncedAt, setLastSyncedAt] = useState<string | null>(null);
  const [storageError, setStorageError] = useState(false);
  const hasSavedCopyRef = useRef(false);
  const [shellReady, setShellReady] = useState(!import.meta.env.PROD);
  const [shellUnavailable, setShellUnavailable] = useState(false);
  const [loadError, setLoadError] = useState<unknown>(null);
  const [feedback, setFeedback] = useState<Feedback | null>(null);
  const [insightsRevision, setInsightsRevision] = useState(0);

  const refreshAll = useCallback(async () => {
    setLoading(!hasSavedCopyRef.current);
    try {
      if (!navigator.onLine) {
        const offlineError = new ApiError("NETWORK_ERROR", "Синхронизация недоступна без подключения к интернету.", {}, true);
        setOnline(false);
        setLoadError(offlineError);
        throw offlineError;
      }
      const [nextProducts, nextPurchases, nextShopping] = await Promise.all([
        api.getProducts(),
        api.getPurchases(),
        api.getShoppingItems(),
      ]);
      setProducts(nextProducts);
      setPurchases(nextPurchases);
      setShoppingItems(nextShopping);
      setOnline(navigator.onLine);
      setLoadError(null);
      const snapshot: OfflineSnapshot = {
        products: nextProducts,
        purchases: nextPurchases,
        shoppingItems: nextShopping,
        lastSyncedAt: new Date().toISOString(),
      };
      try {
        await saveOfflineSnapshot(apiMode, snapshot);
        hasSavedCopyRef.current = true;
        setHasSavedCopy(true);
        setLastSyncedAt(snapshot.lastSyncedAt);
        setStorageError(false);
      } catch {
        setStorageError(true);
      }
    } catch (error) {
      setLoadError(error);
      if (isApiError(error) && error.isNetworkError) setOnline(false);
      throw error;
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    let cancelled = false;
    let cacheReadFinished = false;
    const handleOnline = () => {
      setOnline(true);
      if (cacheReadFinished) void refreshAll().catch(() => undefined);
    };
    const handleOffline = () => {
      setOnline(false);
      setLoading(false);
    };

    window.addEventListener("online", handleOnline);
    window.addEventListener("offline", handleOffline);

    async function restoreAndSync() {
      try {
        const snapshot = await readOfflineSnapshot(apiMode);
        if (!cancelled && snapshot) {
          hasSavedCopyRef.current = true;
          setProducts(snapshot.products);
          setPurchases(snapshot.purchases);
          setShoppingItems(snapshot.shoppingItems);
          setLastSyncedAt(snapshot.lastSyncedAt);
          setHasSavedCopy(true);
        }
      } catch {
        if (!cancelled) setStorageError(true);
      }

      if (cancelled) return;
      cacheReadFinished = true;
      if (navigator.onLine) {
        void refreshAll().catch(() => undefined);
      } else {
        setOnline(false);
        setLoading(false);
      }
    }

    void restoreAndSync();
    return () => {
      cancelled = true;
      window.removeEventListener("online", handleOnline);
      window.removeEventListener("offline", handleOffline);
    };
  }, [refreshAll]);

  useEffect(() => {
    if (!import.meta.env.PROD) return;
    if (!hasSavedCopy) return;
    if (!("serviceWorker" in navigator)) {
      setShellUnavailable(true);
      return;
    }
    let cancelled = false;
    let controlTimer = 0;
    const serviceWorker = navigator.serviceWorker;
    const controlKey = `basketbeat-pwa-controlled:${apiMode}`;
    const markControlled = () => {
      if (!serviceWorker.controller || cancelled) return;
      window.sessionStorage.removeItem(controlKey);
      setShellReady(true);
      setShellUnavailable(false);
    };
    serviceWorker.addEventListener("controllerchange", markControlled);

    async function prepareOfflineShell() {
      await serviceWorker.register("/service-worker.js");
      await serviceWorker.ready;
      if (cancelled) return;
      if (serviceWorker.controller) {
        markControlled();
        return;
      }

      setShellReady(false);
      if (window.sessionStorage.getItem(controlKey) !== "reloaded") {
        window.sessionStorage.setItem(controlKey, "reloaded");
        window.location.reload();
        return;
      }
      controlTimer = window.setTimeout(() => {
        if (!serviceWorker.controller && !cancelled) setShellUnavailable(true);
      }, 1200);
    }

    void prepareOfflineShell().catch(() => {
      if (!cancelled) setShellUnavailable(true);
    });
    return () => {
      cancelled = true;
      window.clearTimeout(controlTimer);
      serviceWorker.removeEventListener("controllerchange", markControlled);
    };
  }, [hasSavedCopy]);

  useEffect(() => {
    if (!feedback) return;
    const timer = window.setTimeout(() => setFeedback(null), 4200);
    return () => window.clearTimeout(timer);
  }, [feedback]);

  async function afterRequest<T>(operation: () => Promise<T>, successMessage: string, refresh: () => Promise<void>): Promise<T> {
    if (!online || !navigator.onLine) {
      throw new ApiError("OFFLINE_WRITE_UNSUPPORTED", "Подключитесь к интернету, чтобы изменить данные.");
    }
    const result = await operation();
    try {
      await refresh();
      setFeedback({ kind: "success", message: successMessage });
    } catch (refreshError) {
      setLoadError(refreshError);
      setFeedback({ kind: "error", message: "Изменение сохранено, но данные не обновились. Нажмите «Обновить данные»." });
    }
    return result;
  }

  const refreshProducts = refreshAll;
  const refreshPurchases = refreshAll;
  const refreshShopping = refreshAll;
  const refreshHistoryAndShopping = refreshAll;

  const createProduct = (request: ProductRequest) =>
    afterRequest(() => api.createProduct(request), "Товар добавлен в каталог.", refreshProducts);
  const createPurchase = async (request: PurchaseRequest) => {
    const result = await afterRequest(() => api.createPurchase(request), "Покупка добавлена в историю.", refreshPurchases);
    setInsightsRevision((value) => value + 1);
    return result;
  };
  const deletePurchase = async (id: number) => {
    const result = await afterRequest(() => api.deletePurchase(id), "Покупка удалена из истории.", refreshPurchases);
    setInsightsRevision((value) => value + 1);
    return result;
  };
  const createShoppingItem = (request: ShoppingItemRequest) =>
    afterRequest(() => api.createShoppingItem(request), "Позиция добавлена в список.", refreshShopping);
  const updateShoppingQuantity = (id: number, quantity: number) =>
    afterRequest(() => api.updateShoppingQuantity(id, { quantity }), "Количество обновлено.", refreshShopping);
  const deleteShoppingItem = (id: number) =>
    afterRequest(() => api.deleteShoppingItem(id), "Позиция удалена из списка.", refreshShopping);
  const completeShoppingItem = async (id: number, request: CompleteShoppingRequest) => {
    const result = await afterRequest(() => api.completeShoppingItem(id, request), "Покупка сохранена в истории.", refreshHistoryAndShopping);
    setInsightsRevision((value) => value + 1);
    return result;
  };
  const addPredictionToList = async (productId: number) => {
    const result = await afterRequest(() => api.addPredictionToShoppingList(productId), "Рекомендация добавлена в список.", refreshShopping);
    setInsightsRevision((value) => value + 1);
    return result;
  };

  function requireReceiptOnline() {
    if (!online || !navigator.onLine) {
      throw new ApiError("OFFLINE_WRITE_UNSUPPORTED", "Подключитесь к интернету, чтобы загрузить и подтвердить чек.");
    }
  }

  const uploadReceipt = (image: File) => {
    requireReceiptOnline();
    return api.createReceiptImportDraft(image);
  };
  const loadReceiptDraft = (draftId: string) => {
    requireReceiptOnline();
    return api.getReceiptImportDraft(draftId);
  };
  const saveReceiptReview = (draftId: string, request: ReceiptImportReviewRequest) => {
    requireReceiptOnline();
    return api.updateReceiptImportReview(draftId, request);
  };
  const confirmReceipt = async (draftId: string) => {
    requireReceiptOnline();
    const result = await afterRequest(
      () => api.confirmReceiptImportDraft(draftId),
      "Покупки из чека добавлены в историю.",
      refreshPurchases,
    );
    setInsightsRevision((value) => value + 1);
    return result;
  };

  const activeShoppingCount = shoppingItems.filter((item) => !item.purchased).length;
  const pageTitle = page === "list" ? "Список покупок" : page === "history" ? "История" : "Каталог";

  return (
    <div className="app-shell">
      <aside className="desktop-sidebar">
        <Logo />
        <div className="sidebar-section-label">ПЛАНИРОВАНИЕ</div>
        <Navigation onNavigate={setPage} page={page} shoppingCount={activeShoppingCount} />
        <div className="sidebar-bottom">
          <div className="sidebar-note-mark"><ShoppingBasket aria-hidden="true" size={17} /></div>
          <p>Покупки в порядке —<br />голова свободнее.</p>
          <span>Личный список продуктов</span>
        </div>
      </aside>

      <div className="main-shell">
        <header className="topbar">
          <div className="mobile-brand"><Logo /></div>
          <div className="topbar-context">
            <span className="topbar-context-dot" aria-hidden="true" />
            <span>Мой список</span>
            <span className="topbar-separator" aria-hidden="true">/</span>
            <strong>{pageTitle}</strong>
          </div>
          <div className={"mode-indicator " + (apiMode === "mock" ? "mode-demo" : "mode-live")}>
            <span aria-hidden="true" className="mode-dot" />
            {apiMode === "mock" ? "Демо-режим" : "API"}
          </div>
        </header>

        <main className="main-content">
          {apiMode === "mock" ? (
            <div className="demo-banner" role="note">
              <span className="demo-marker">DEMO</span>
              <span>Показаны примеры. Данные хранятся только в этом браузере и не являются вашими покупками.</span>
            </div>
          ) : null}
          <OfflineStatus
            hasSavedCopy={hasSavedCopy}
            lastSyncedAt={lastSyncedAt}
            onRetry={() => void refreshAll().catch(() => undefined)}
            online={online}
            storageError={storageError}
            shellReady={shellReady}
            shellUnavailable={shellUnavailable}
          />
          {loadError && !(isApiError(loadError) && loadError.isNetworkError) ? <ErrorNote error={loadError} onRetry={() => void refreshAll().catch(() => undefined)} /> : null}
          {!online && !hasSavedCopy ? (
            <div className="offline-no-data" role="status">
              <span className="offline-no-data-icon"><WifiOff aria-hidden="true" size={23} /></span>
              <h2>Пока нечего показать без сети</h2>
              <p>Каталог, история и список появятся здесь после первой загрузки демоданных и сохранения на устройстве.</p>
              <button className="button button-secondary" onClick={() => void refreshAll().catch(() => undefined)} type="button">Повторить загрузку</button>
            </div>
          ) : page === "list" ? (
            <ShoppingPage
              insightsRevision={insightsRevision}
              items={shoppingItems}
              loading={loading}
              online={online}
              onComplete={completeShoppingItem}
              onAddPrediction={addPredictionToList}
              onCreate={createShoppingItem}
              onDelete={deleteShoppingItem}
              onGoToCatalog={() => setPage("products")}
              onUpdateQuantity={updateShoppingQuantity}
              products={products}
            />
          ) : page === "history" ? (
            <HistoryPage
              loading={loading}
              onConfirmReceipt={confirmReceipt}
              onCreate={createPurchase}
              onDelete={deletePurchase}
              onLoadReceiptDraft={loadReceiptDraft}
              onSaveReceiptReview={saveReceiptReview}
              onUploadReceipt={uploadReceipt}
              online={online}
              products={products}
              purchases={purchases}
            />
          ) : (
            <ProductPage insightsRevision={insightsRevision} loading={loading} onCreate={createProduct} online={online} products={products} />
          )}
          <footer className="app-footer">
            <span>BasketBeat</span>
            <span>Покупки, которые помнятся</span>
          </footer>
        </main>

        <nav aria-label="Основная навигация" className="mobile-nav">
          {navigation.map((item) => {
            const Icon = item.icon;
            const selected = page === item.id;
            return (
              <button aria-current={selected ? "page" : undefined} className={"mobile-nav-item" + (selected ? " mobile-nav-selected" : "")} key={item.id} onClick={() => setPage(item.id)} type="button">
                <span className="mobile-nav-icon"><Icon aria-hidden="true" size={20} />{item.id === "list" && activeShoppingCount > 0 ? <span className="mobile-nav-dot" /> : null}</span>
                <span>{item.label === "Список покупок" ? "Список" : item.label}</span>
              </button>
            );
          })}
        </nav>
      </div>

      {feedback ? (
        <div className={"toast toast-" + feedback.kind} role={feedback.kind === "error" ? "alert" : "status"}>
          {feedback.kind === "success" ? <CheckCircle2 aria-hidden="true" size={18} /> : <CircleHelp aria-hidden="true" size={18} />}
          <span>{feedback.message}</span>
          <button aria-label="Скрыть сообщение" className="toast-close" onClick={() => setFeedback(null)} type="button"><X size={16} /></button>
        </div>
      ) : null}
    </div>
  );
}

export default App;
