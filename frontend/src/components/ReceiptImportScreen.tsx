import { useEffect, useMemo, useRef, useState, type ChangeEvent } from "react";
import {
  ArrowLeft,
  BadgeCheck,
  CalendarDays,
  Check,
  CheckCircle2,
  FileImage,
  FileUp,
  LoaderCircle,
  RefreshCw,
  Sparkles,
  Trash2,
  TriangleAlert,
  WifiOff,
} from "lucide-react";
import { ApiError, isApiError, userMessage } from "../api/errors";
import { apiMode } from "../api";
import { convertReceiptImageForUpload, ReceiptImageConversionError, sniffReceiptImageFormat } from "../lib/receiptImage";
import type {
  Product,
  ProductCategory,
  ProductUnit,
  ReceiptConfirmation,
  ReceiptImportDraft,
  ReceiptImportDraftLine,
  ReceiptImportReviewRequest,
} from "../api/types";
import { categoryOptions, formatDate, formatPrice, formatQuantity, todayMoscow, unitLabels, unitOptions } from "../lib/format";

const maxImageBytes = 10 * 1024 * 1024;
const newProductChoice = "new";
const draftStorageKey = `basketbeat:receipt-import-draft:${apiMode}`;

function readStoredDraftId(): string | null {
  try {
    return window.sessionStorage.getItem(draftStorageKey);
  } catch {
    return null;
  }
}

function storeDraftId(draftId: string | null): void {
  try {
    if (draftId) window.sessionStorage.setItem(draftStorageKey, draftId);
    else window.sessionStorage.removeItem(draftStorageKey);
  } catch {
    // Drafts remain available during this view if session storage is blocked.
  }
}

interface ReviewLineState {
  source: ReceiptImportDraftLine;
  included: boolean;
  productChoice: string;
  productName: string;
  category: ProductCategory;
  unit: ProductUnit;
  quantityText: string;
  priceText: string;
  nameEdited: boolean;
}

interface ReceiptImportScreenProps {
  products: Product[];
  online: boolean;
  onClose: () => void;
  onUpload: (image: File) => Promise<ReceiptImportDraft>;
  onLoadDraft: (draftId: string) => Promise<ReceiptImportDraft>;
  onSaveReview: (draftId: string, request: ReceiptImportReviewRequest) => Promise<ReceiptImportDraft>;
  onConfirm: (draftId: string) => Promise<ReceiptConfirmation>;
}

function parseDecimal(value: string): number | null {
  const normalized = value.trim().replace(",", ".");
  if (!normalized || !/^(?:\d+\.?\d*|\.\d+)$/.test(normalized)) return null;
  const parsed = Number(normalized);
  return Number.isFinite(parsed) ? parsed : null;
}

function hasValidDecimalPrecision(value: string, maximumFractionDigits: number): boolean {
  const normalized = value.trim().replace(",", ".");
  const decimalPoint = normalized.indexOf(".");
  // Check the entered decimal scale; binary floating-point multiplication can reject valid cents.
  return decimalPoint < 0 || normalized.length - decimalPoint - 1 <= maximumFractionDigits;
}

function decimalText(value: number | null): string {
  return value === null ? "" : new Intl.NumberFormat("ru-RU", { maximumFractionDigits: 3, useGrouping: false }).format(value);
}

function normalizedName(value: string): string {
  return value.trim().replace(/\s+/g, " ").toLocaleLowerCase("ru-RU");
}

function lineState(line: ReceiptImportDraftLine, products: Product[]): ReviewLineState {
  const catalogProduct = line.productId === null
    ? products.find((product) => normalizedName(product.name) === normalizedName(line.suggestedName ?? ""))
    : products.find((product) => product.id === line.productId);
  const catalogId = line.productId ?? catalogProduct?.id;
  const choice = catalogId !== undefined && catalogId !== null
    ? String(catalogId)
    : line.newProduct || line.suggestedName
      ? newProductChoice
      : "";

  return {
    source: line,
    included: line.included,
    productChoice: choice,
    productName: line.newProduct?.name ?? line.suggestedName ?? "",
    category: line.newProduct?.category ?? catalogProduct?.category ?? "OTHER",
    unit: line.newProduct?.unit ?? catalogProduct?.unit ?? "PIECE",
    quantityText: decimalText(line.quantity ?? line.suggestedQuantity),
    priceText: decimalText(line.price ?? line.suggestedPrice),
    nameEdited: line.newProduct !== null,
  };
}

function toReviewRequest(purchaseDate: string, lines: ReviewLineState[]): ReceiptImportReviewRequest {
  return {
    purchaseDate: purchaseDate || null,
    lines: lines.map((line) => {
      const productId = line.productChoice && line.productChoice !== newProductChoice
        ? Number(line.productChoice)
        : null;
      const name = line.productName.trim().replace(/\s+/g, " ");
      const newProduct = line.productChoice === newProductChoice && name
        ? { name, category: line.category, unit: line.unit }
        : null;
      return {
        lineId: line.source.lineId,
        included: line.included,
        productId,
        newProduct,
        quantity: parseDecimal(line.quantityText),
        price: parseDecimal(line.priceText),
      };
    }),
  };
}

function formatExpiry(value: string): string {
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return value;
  return new Intl.DateTimeFormat("ru-RU", { dateStyle: "medium", timeStyle: "short" }).format(date);
}

async function validateImage(file: File): Promise<string | null> {
  if (file.size > maxImageBytes) return "Фото должно быть не больше 10 MiB. Выберите файл меньшего размера.";
  if (file.size === 0) return "Файл пустой. Выберите другое фото чека.";
  const format = await sniffReceiptImageFormat(file);
  if (format === "unsupported") return "Формат не распознан. Загрузите фото в JPEG, PNG или WebP.";
  return null;
}

function formatFileSize(bytes: number): string {
  if (bytes < 102400) return new Intl.NumberFormat("ru-RU", { maximumFractionDigits: 0 }).format(bytes / 1024) + " KiB";
  return new Intl.NumberFormat("ru-RU", { maximumFractionDigits: 1 }).format(bytes / 1024 / 1024) + " MiB";
}

function russianCount(count: number, one: string, few: string, many: string): string {
  const lastTwo = count % 100;
  const last = count % 10;
  const form = lastTwo >= 11 && lastTwo <= 14 ? many : last === 1 ? one : last >= 2 && last <= 4 ? few : many;
  return `${count} ${form}`;
}

function validationError(message: string): ApiError {
  return new ApiError("RECEIPT_REVIEW_INCOMPLETE", message);
}

function validateReview(purchaseDate: string, lines: ReviewLineState[], products: Product[]): string | null {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(purchaseDate) || purchaseDate > todayMoscow()) {
    return "Укажите дату покупки сегодня или раньше.";
  }
  const included = lines.filter((line) => line.included);
  if (included.length === 0) return "Оставьте хотя бы одну строку чека.";
  for (const line of included) {
    if (!line.productChoice) return `Выберите товар для строки «${line.source.originalText}».`;
    const quantity = parseDecimal(line.quantityText);
    if (quantity === null || quantity < 0.001 || quantity > 9999999.999 || !hasValidDecimalPrecision(line.quantityText, 3)) {
      return `Проверьте количество для строки «${line.source.originalText}» (от 0,001, не более трёх знаков).`;
    }
    if (line.priceText.trim()) {
      const price = parseDecimal(line.priceText);
      if (price === null || price < 0 || price > 99999999.99 || !hasValidDecimalPrecision(line.priceText, 2)) {
        return `Проверьте общую стоимость строки «${line.source.originalText}» (не более двух знаков).`;
      }
    }
    if (line.productChoice === newProductChoice) {
      const productName = line.productName.trim().replace(/\s+/g, " ");
      if (!productName || productName.length > 255) return "Название нового товара должно содержать от 1 до 255 символов.";
      if (products.some((product) => normalizedName(product.name) === normalizedName(productName))) {
        return `«${productName}» уже есть в каталоге. Выберите этот товар в списке.`;
      }
    } else if (!products.some((product) => product.id === Number(line.productChoice))) {
      return "Выбранный товар не найден в каталоге. Обновите страницу и попробуйте снова.";
    }
  }

  const newProducts = new Map<string, { category: ProductCategory; unit: ProductUnit }>();
  for (const line of included.filter((entry) => entry.productChoice === newProductChoice)) {
    const key = normalizedName(line.productName);
    const previous = newProducts.get(key);
    if (previous && (previous.category !== line.category || previous.unit !== line.unit)) {
      return `Для товара «${line.productName.trim()}» выберите одинаковые категорию и единицу во всех строках.`;
    }
    newProducts.set(key, { category: line.category, unit: line.unit });
  }
  return null;
}

function actionErrorText(error: unknown): string {
  if (isApiError(error)) {
    if (error.code === "RECEIPT_DRAFT_EXPIRED") return "Срок действия черновика истёк. Загрузите чек ещё раз.";
    if (error.code === "RECEIPT_NOT_READABLE") return "Не удалось распознать строки. Снимите чек целиком, без бликов и размытия.";
    if (error.code === "RECEIPT_RECOGNITION_UNAVAILABLE") return "Распознавание временно недоступно. Проверьте подключение и попробуйте позже.";
  }
  return userMessage(error);
}

function ReviewError({ error }: { error: unknown }) {
  return <div className="receipt-error" role="alert"><TriangleAlert aria-hidden="true" size={18} /><span>{actionErrorText(error)}</span></div>;
}

export function ReceiptImportScreen({ products, online, onClose, onUpload, onLoadDraft, onSaveReview, onConfirm }: ReceiptImportScreenProps) {
  const [draft, setDraft] = useState<ReceiptImportDraft | null>(null);
  const [lines, setLines] = useState<ReviewLineState[]>([]);
  const [purchaseDate, setPurchaseDate] = useState("");
  const [selectedFile, setSelectedFile] = useState<File | null>(null);
  const [error, setError] = useState<unknown>(null);
  const [uploadError, setUploadError] = useState<string | null>(null);
  const [uploading, setUploading] = useState(false);
  const [saving, setSaving] = useState(false);
  const [confirming, setConfirming] = useState(false);
  const [storedDraftId, setStoredDraftId] = useState<string | null>(readStoredDraftId);
  const [loadingDraft, setLoadingDraft] = useState(() => readStoredDraftId() !== null);
  const [dirty, setDirty] = useState(false);
  const [confirmation, setConfirmation] = useState<ReceiptConfirmation | null>(null);
  const confirmLock = useRef(false);
  const resumeLock = useRef(false);
  const chooseFileRef = useRef<HTMLInputElement>(null);
  const cameraFileRef = useRef<HTMLInputElement>(null);
  const purchaseDateInputRef = useRef<HTMLInputElement>(null);

  const activeCount = useMemo(() => lines.filter((line) => line.included).length, [lines]);
  const lineEntries = lines.map((line, index) => ({ line, index }));
  const includedLines = lineEntries.filter(({ line }) => line.included);
  const excludedLines = lineEntries.filter(({ line }) => !line.included);
  const expired = draft !== null && Date.now() >= new Date(draft.expiresAt).getTime();
  const recognitionReady = draft?.recognitionStatus === "READY";

  function applyDraft(next: ReceiptImportDraft) {
    setDraft(next);
    setPurchaseDate(next.purchaseDate ?? "");
    setLines(next.lines.map((line) => lineState(line, products)));
    setDirty(false);
  }

  useEffect(() => {
    if (!online || !storedDraftId || resumeLock.current) return;
    resumeLock.current = true;
    setLoadingDraft(true);
    setError(null);
    void onLoadDraft(storedDraftId)
      .then(async (saved) => {
        applyDraft(saved);
        if (saved.status === "CONFIRMED") setConfirmation(await onConfirm(saved.draftId));
      })
      .catch((loadError) => {
        setError(loadError);
        if (isApiError(loadError) && (loadError.code === "RECEIPT_DRAFT_EXPIRED" || loadError.code === "RECEIPT_DRAFT_NOT_FOUND")) {
          storeDraftId(null);
          setStoredDraftId(null);
        }
      })
      .finally(() => setLoadingDraft(false));
  }, [online, storedDraftId]);

  useEffect(() => {
    if (!draft || draft.recognitionStatus !== "PROCESSING" || confirmation || !online) return;
    const draftId = draft.draftId;
    let active = true;
    let timer: number | null = null;

    async function pollRecognition() {
      try {
        const response = await onLoadDraft(draftId);
        if (!active) return;
        if (response.recognitionStatus === "PROCESSING") {
          timer = window.setTimeout(() => void pollRecognition(), 2500);
        } else {
          applyDraft(response);
        }
      } catch (pollError) {
        if (!active) return;
        setError(pollError);
        timer = window.setTimeout(() => void pollRecognition(), 5000);
      }
    }

    void pollRecognition();
    return () => {
      active = false;
      if (timer !== null) window.clearTimeout(timer);
    };
  }, [draft?.draftId, draft?.recognitionStatus, confirmation, online]);

  async function upload(file: File | undefined) {
    if (!file) return;
    setError(null);
    setUploadError(null);
    const problem = await validateImage(file);
    if (problem) {
      setUploadError(problem);
      return;
    }
    if (!online) {
      setUploadError("Чтобы загрузить чек, подключитесь к интернету. Офлайн-загрузка недоступна.");
      return;
    }

    setUploading(true);
    try {
      const uploadFile = await convertReceiptImageForUpload(file);
      const convertedProblem = await validateImage(uploadFile);
      if (convertedProblem) {
        setUploadError(convertedProblem);
        return;
      }
      setSelectedFile(uploadFile);
      const created = await onUpload(uploadFile);
      storeDraftId(created.draftId);
      setStoredDraftId(created.draftId);
      resumeLock.current = true;
      applyDraft(created);
    } catch (uploadErrorValue) {
      if (uploadErrorValue instanceof ReceiptImageConversionError) {
        setUploadError(uploadErrorValue.message);
      } else {
        setError(uploadErrorValue);
      }
    } finally {
      setUploading(false);
    }
  }

  function updateLine(lineId: string, update: Partial<ReviewLineState>) {
    setDirty(true);
    const changedName = update.productName !== undefined || update.productChoice !== undefined;
    setLines((current) => current.map((line) => line.source.lineId === lineId
      ? { ...line, ...update, nameEdited: update.nameEdited ?? (changedName || line.nameEdited) }
      : line));
  }

  function updateDate(value: string) {
    setPurchaseDate(value);
    setDirty(true);
  }

  function currentPurchaseDate(): string {
    // Native date inputs can update their DOM value before React's change event
    // reaches this component (notably in WebKit). Read the input at submission
    // time so the exact value the user sees is persisted to the server.
    return purchaseDateInputRef.current?.value ?? purchaseDate;
  }

  async function saveDraft(): Promise<boolean> {
    if (!draft || !online || saving || confirming) return false;
    setSaving(true);
    setError(null);
    try {
      const submittedDate = currentPurchaseDate();
      setPurchaseDate(submittedDate);
      const saved = await onSaveReview(draft.draftId, toReviewRequest(submittedDate, lines));
      setDraft(saved);
      setLines((current) => current.map((line) => {
        const source = saved.lines.find((entry) => entry.lineId === line.source.lineId);
        if (!source) return line;
        return {
          ...line,
          source,
          included: source.included,
          productChoice: source.productId !== null ? String(source.productId) : source.newProduct ? newProductChoice : line.productChoice,
          productName: source.newProduct?.name ?? line.productName,
          category: source.newProduct?.category ?? line.category,
          unit: source.newProduct?.unit ?? line.unit,
          quantityText: source.quantity === null ? line.quantityText : String(source.quantity),
          priceText: source.price === null ? line.priceText : String(source.price),
        };
      }));
      setDirty(false);
      return true;
    } catch (saveError) {
      setError(saveError);
      return false;
    } finally {
      setSaving(false);
    }
  }

  function applyConfirmation(result: ReceiptConfirmation) {
    setConfirmation(result);
    storeDraftId(null);
    setStoredDraftId(null);
    setDirty(false);
  }

  async function recoverConfirmedDraft(draftId: string): Promise<boolean> {
    const saved = await onLoadDraft(draftId);
    if (saved.status !== "CONFIRMED") return false;
    setDraft(saved);
    applyConfirmation(await onConfirm(draftId));
    return true;
  }

  async function confirmDraft() {
    if (!draft || confirmLock.current || !online || expired) return;
    const submittedDate = currentPurchaseDate();
    const problem = validateReview(submittedDate, lines, products);
    confirmLock.current = true;
    setConfirming(true);
    setError(null);
    if (problem) {
      try {
        if (await recoverConfirmedDraft(draft.draftId)) return;
        setError(validationError(problem));
      } catch (recoveryError) {
        setError(recoveryError);
      } finally {
        confirmLock.current = false;
        setConfirming(false);
      }
      return;
    }
    try {
      setPurchaseDate(submittedDate);
      const saved = await onSaveReview(draft.draftId, toReviewRequest(submittedDate, lines));
      setDraft(saved);
      const result = await onConfirm(draft.draftId);
      applyConfirmation(result);
    } catch (confirmErrorValue) {
      try {
        if (await recoverConfirmedDraft(draft.draftId)) return;
      } catch {
        // Keep the original request error if the recovery read also fails.
      }
      setError(confirmErrorValue);
    } finally {
      confirmLock.current = false;
      setConfirming(false);
    }
  }

  async function refreshDraft() {
    if (!draft || !online || loadingDraft || saving || confirming) return;
    setLoadingDraft(true);
    setError(null);
    try {
      const saved = await onLoadDraft(draft.draftId);
      applyDraft(saved);
      if (saved.status === "CONFIRMED") {
        setConfirmation(await onConfirm(saved.draftId));
        storeDraftId(null);
        setStoredDraftId(null);
      }
    } catch (loadError) {
      setError(loadError);
      if (isApiError(loadError) && (loadError.code === "RECEIPT_DRAFT_EXPIRED" || loadError.code === "RECEIPT_DRAFT_NOT_FOUND")) {
        storeDraftId(null);
        setStoredDraftId(null);
      }
    } finally {
      setLoadingDraft(false);
    }
  }

  function closeScreen() {
    if (dirty && !confirmation && !window.confirm("Есть несохранённые исправления. Вернуться без сохранения?")) return;
    onClose();
  }

  function resetImport() {
    if (uploading || loadingDraft || saving || confirming) return;
    storeDraftId(null);
    setStoredDraftId(null);
    setDraft(null);
    setLines([]);
    setPurchaseDate("");
    setSelectedFile(null);
    setError(null);
    setUploadError(null);
    setDirty(false);
    setConfirmation(null);
    resumeLock.current = false;
    if (chooseFileRef.current) chooseFileRef.current.value = "";
    if (cameraFileRef.current) cameraFileRef.current.value = "";
  }

  function resetDraft() {
    if (dirty && !window.confirm("Сбросить черновик и начать заново? Несохранённые правки потеряются; покупки в историю не попадут.")) return;
    resetImport();
  }

  function handleFileInput(event: ChangeEvent<HTMLInputElement>) {
    void upload(event.target.files?.[0]);
    event.target.value = "";
  }

  return (
    <section className="receipt-screen" aria-labelledby="receipt-title">
      <div className="receipt-screen-topline">
        <button className="receipt-back" onClick={closeScreen} type="button"><ArrowLeft aria-hidden="true" size={18} /> История покупок</button>
        {draft && !confirmation ? (
          <div className="receipt-draft-tools">
            <span className="receipt-draft-state"><span className="receipt-state-dot" /> Черновик сохранён</span>
            <button className="receipt-reset-button" disabled={uploading || loadingDraft || saving || confirming} onClick={resetDraft} type="button">
              <Trash2 aria-hidden="true" size={14} /> Сбросить
            </button>
          </div>
        ) : null}
      </div>

      {confirmation ? (
        <div className="receipt-success-card" role="status">
          <span className="receipt-success-icon"><CheckCircle2 aria-hidden="true" size={30} /></span>
          <p className="eyebrow">Чек обработан</p>
          <h1 id="receipt-title">Покупки добавлены в историю</h1>
          <p>Сохранено в истории: {confirmation.purchases.length} {confirmation.purchases.length === 1 ? "покупка" : confirmation.purchases.length < 5 ? "покупки" : "покупок"}. Дата: {formatDate(confirmation.purchases[0]!.purchaseDate)}.</p>
          <ul aria-label="Покупки из чека" className="receipt-success-list">
            {confirmation.purchases.map((purchase) => {
              const unit = products.find((product) => product.id === purchase.productId)?.unit;
              return (
                <li className="receipt-success-purchase" key={purchase.id}>
                  <strong>{purchase.productName}</strong>
                  <span>{formatQuantity(purchase.quantity)}{unit ? ` ${unitLabels[unit]}` : ""}</span>
                  {purchase.price === null ? <small>Сумма не указана</small> : <small>Общая стоимость: {formatPrice(purchase.price)}</small>}
                </li>
              );
            })}
          </ul>
          <button className="button button-primary" onClick={onClose} type="button"><Check aria-hidden="true" size={17} /> Вернуться в историю</button>
        </div>
      ) : !draft ? (
        <>
          <header className="receipt-intro">
            <span className="receipt-icon"><FileImage aria-hidden="true" size={23} /></span>
            <p className="eyebrow">История покупок</p>
            <h1 id="receipt-title">Добавить чек</h1>
            <p>Загрузите фото — мы распознаем строки, а вы проверите дату, товары и суммы перед сохранением.</p>
          </header>

          <div className="receipt-upload-card">
            <span className="receipt-upload-illustration"><FileUp aria-hidden="true" size={27} /></span>
            <h2>Выберите фото чека</h2>
            <p>Подойдут JPEG, PNG, WebP и фото HEIC/HEIF с iPhone до 10 MiB.</p>
            <div className="receipt-upload-actions">
              <button className="button button-primary" disabled={!online || uploading || loadingDraft} onClick={() => chooseFileRef.current?.click()} type="button">
                {uploading ? <LoaderCircle className="spin" size={18} /> : <FileImage aria-hidden="true" size={18} />}
                {uploading ? "Распознаём чек…" : "Выбрать фото"}
              </button>
              <button className="button button-secondary" disabled={!online || uploading || loadingDraft} onClick={() => cameraFileRef.current?.click()} type="button">
                <FileUp aria-hidden="true" size={18} /> Сделать снимок
              </button>
            </div>
            <input accept="image/jpeg,image/png,image/webp,image/heic,image/heif,.jpg,.jpeg,.png,.webp,.heic,.heif" className="visually-hidden" onChange={handleFileInput} ref={chooseFileRef} type="file" />
            <input accept="image/jpeg,image/png,image/webp,image/heic,image/heif,.jpg,.jpeg,.png,.webp,.heic,.heif" capture="environment" className="visually-hidden" onChange={handleFileInput} ref={cameraFileRef} type="file" />
            <div className="receipt-upload-footnote"><BadgeCheck aria-hidden="true" size={16} /> Используйте только демонстрационные изображения. В этой версии распознавание имитируется локально.</div>
          </div>

          {!online ? <div className="receipt-offline-note" role="status"><WifiOff aria-hidden="true" size={18} /> Загрузка чека недоступна без подключения к интернету.</div> : null}
          {loadingDraft ? <div className="receipt-loading" role="status"><LoaderCircle className="spin" aria-hidden="true" size={18} /> Восстанавливаем сохранённый черновик…</div> : null}
          {uploading ? <div className="receipt-loading" role="status"><LoaderCircle className="spin" aria-hidden="true" size={18} /> Подготавливаем фото и распознаём строки чека…</div> : null}
          {uploadError || error ? (
            <div className="receipt-upload-feedback">
              {uploadError ? <div className="receipt-error" role="alert"><TriangleAlert aria-hidden="true" size={18} /><span>{uploadError}</span></div> : null}
              {error ? <ReviewError error={error} /> : null}
              <div className="receipt-reset-actions">
                <button className="button button-secondary" disabled={uploading || loadingDraft} onClick={resetImport} type="button">
                  <RefreshCw aria-hidden="true" size={16} /> Очистить и начать заново
                </button>
              </div>
            </div>
          ) : null}
        </>
      ) : (
        <>
          <header className="receipt-review-heading">
            <div>
              <p className="eyebrow">Проверьте перед сохранением</p>
              <h1 id="receipt-title">Черновик чека</h1>
              <p>В историю попадут только включённые строки после подтверждения.</p>
            </div>
            <button aria-label="Обновить черновик с сервера" className="icon-button" disabled={!online || loadingDraft || saving || confirming} onClick={() => void refreshDraft()} type="button">
              {loadingDraft ? <LoaderCircle className="spin" size={18} /> : <RefreshCw size={18} />}
            </button>
          </header>

          <div className="receipt-draft-meta">
            <div className="receipt-meta-file"><span className="receipt-meta-icon"><FileImage aria-hidden="true" size={18} /></span><span><strong>{selectedFile?.name ?? "Фото чека"}</strong><small>{selectedFile ? formatFileSize(selectedFile.size) : "Фото удалено после распознавания"}</small></span></div>
            <p><CalendarDays aria-hidden="true" size={16} /> Черновик действует до {formatExpiry(draft.expiresAt)}</p>
          </div>

          <div className="receipt-uncommitted-note"><CheckCircle2 aria-hidden="true" size={17} /><span>Покупки пока не созданы. Они появятся в истории после подтверждения.</span></div>
          {draft.recognitionStatus === "PROCESSING" ? (
            <div className="receipt-gemini-status" role="status" aria-live="polite">
              <LoaderCircle aria-hidden="true" className="spin" size={17} />
              <span>Демо имитирует получение даты и товарных строк. Файл не отправляется внешнему сервису; загрузка не создаёт покупок.</span>
            </div>
          ) : null}
          {draft.recognitionStatus === "FAILED" ? (
            <div className="receipt-gemini-status receipt-gemini-status-fallback" role="status" aria-live="polite">
              <TriangleAlert aria-hidden="true" size={17} />
              <span>Демонстрационный черновик не сформирован. Покупки не созданы. Попробуйте снова.</span>
            </div>
          ) : null}

          {draft.recognitionStatus === "READY" && draft.recognitionSource === "TESSERACT" && draft.incomplete ? (
            <div className="receipt-gemini-status receipt-gemini-status-fallback" role="alert">
              <TriangleAlert aria-hidden="true" size={17} />
              <span><strong>Демонстрация неполного черновика.</strong> Показан сценарий неполных данных. Проверьте строки, количества, суммы и дату.</span>
            </div>
          ) : null}
          {draft.recognitionStatus === "READY" && draft.recognitionSource === "GEMINI" ? (
            <div className="receipt-gemini-status" role="status">
              <Sparkles aria-hidden="true" size={17} />
              <span>Демонстрационные данные имитируют распознавание. Проверьте каждую строку и подтвердите дату перед сохранением.</span>
            </div>
          ) : null}
          {draft.validationWarnings.map((warning, index) => (
            <div className="receipt-gemini-status receipt-gemini-status-fallback" key={`draft-warning-${index}`} role="alert">
              <TriangleAlert aria-hidden="true" size={17} /><span>{warning}</span>
            </div>
          ))}
          {draft.dateRaw !== null ? (
            <div className="receipt-gemini-status" role="note">
              <CalendarDays aria-hidden="true" size={17} />
              <span>Дата на чеке: <strong>{draft.dateRaw}</strong>. Распознанная дата: <strong>{draft.suggestedPurchaseDate ?? "не определена — укажите по фото"}</strong>.</span>
            </div>
          ) : null}
          {draft.totalDue !== null ? (
            <div className="receipt-gemini-status" role="note">
              <span>Итог к оплате по чеку: <strong>{formatPrice(draft.totalDue)}</strong>. Проверьте сумму по фото.</span>
            </div>
          ) : null}

          <label className="field receipt-date-field">
            <span>Дата покупки · проверьте по фото</span>
            <input disabled={!online || !recognitionReady || confirming} max={todayMoscow()} onChange={(event) => updateDate(event.currentTarget.value)} onInput={(event) => updateDate(event.currentTarget.value)} ref={purchaseDateInputRef} required type="date" value={purchaseDate} />
          </label>

          <div className="receipt-lines-heading">
            <div><h2>Попадут в историю</h2><span>{russianCount(activeCount, "строка", "строки", "строк")}</span></div>
            <span>Цена — за всю строку</span>
          </div>

          {includedLines.length > 0 ? (
            <div className="receipt-line-list">
              {includedLines.map(({ line, index }) => (
                <article className="receipt-line-card" key={line.source.lineId}>
                  <div className="receipt-line-top">
                    <span className="receipt-line-index">{String(index + 1).padStart(2, "0")}</span>
                    <div className="receipt-original-text"><span>Исходная строка чека</span><strong>{line.source.originalText}</strong></div>
                    <span className="receipt-line-status"><CheckCircle2 aria-hidden="true" size={14} />Включена</span>
                    <button aria-label={"Исключить строку " + (line.productName || index + 1)} className="icon-button receipt-remove-line" disabled={!online || confirming} onClick={() => updateLine(line.source.lineId, { included: false })} type="button"><Trash2 aria-hidden="true" size={17} /></button>
                  </div>
                  <label className="field receipt-product-choice">
                    <span>Товар в каталоге или новый</span>
                    <select disabled={!online || confirming} onChange={(event) => {
                      const value = event.target.value;
                      const product = products.find((entry) => String(entry.id) === value);
                      updateLine(line.source.lineId, product
                        ? { productChoice: value, productName: product.name, category: product.category, unit: product.unit }
                        : { productChoice: value, productName: line.productName || line.source.suggestedName || "", category: "OTHER", unit: "PIECE" });
                    }} value={line.productChoice}>
                      <option value="">Выберите товар…</option>
                      <option value={newProductChoice}>Создать новый товар</option>
                      {products.map((product) => <option key={product.id} value={product.id}>{product.name} · {unitLabels[product.unit]}</option>)}
                    </select>
                  </label>

                  {line.productChoice === newProductChoice ? (
                    <>
                      <label className="field">
                        <span>Название товара</span>
                        <input autoComplete="off" disabled={!online || confirming} maxLength={255} onChange={(event) => updateLine(line.source.lineId, { productName: event.target.value })} placeholder="Например, творог" value={line.productName} />
                      </label>
                      <div className="field-pair receipt-new-product-fields">
                        <label className="field"><span>Категория</span><select disabled={!online || confirming} onChange={(event) => updateLine(line.source.lineId, { category: event.target.value as ProductCategory })} value={line.category}>{categoryOptions.map(([value, label]) => <option key={value} value={value}>{label}</option>)}</select></label>
                        <label className="field"><span>Единица</span><select disabled={!online || confirming} onChange={(event) => updateLine(line.source.lineId, { unit: event.target.value as ProductUnit })} value={line.unit}>{unitOptions.map(([value, label]) => <option key={value} value={value}>{label}</option>)}</select></label>
                      </div>
                    </>
                  ) : line.productChoice ? (
                    <div className="receipt-selected-product"><CheckCircle2 aria-hidden="true" size={16} /><span>{line.productName}</span><small>{categoryOptions.find(([value]) => value === line.category)?.[1] ?? "Каталог"}</small></div>
                  ) : null}

                  <div className="field-pair receipt-numbers">
                    <label className="field"><span>Количество</span><div className="input-with-suffix"><input disabled={!online || !recognitionReady || confirming} inputMode="decimal" onChange={(event) => updateLine(line.source.lineId, { quantityText: event.target.value })} placeholder="Укажите" value={line.quantityText} /><span>{unitLabels[line.productChoice === newProductChoice ? line.unit : products.find((product) => product.id === Number(line.productChoice))?.unit ?? "PIECE"]}</span></div></label>
                    <label className="field"><span>Сумма строки <span className="optional-label">необязательно</span></span><div className="input-with-suffix"><input disabled={!online || !recognitionReady || confirming} inputMode="decimal" onChange={(event) => updateLine(line.source.lineId, { priceText: event.target.value })} placeholder="Не указана" value={line.priceText} /><span>сумма</span></div></label>
                  </div>
                  {line.source.suggestedUnitPrice !== null ? <p className="receipt-uncertain-note">Цена за единицу по чеку: {formatPrice(line.source.suggestedUnitPrice)}.</p> : null}
                  {line.source.evidence ? <p className="receipt-evidence">Фрагмент распознавания: «{line.source.evidence}»</p> : null}
                  {line.source.validationWarnings.map((warning, warningIndex) => (
                    <p className="receipt-uncertain-note" key={`${line.source.lineId}-warning-${warningIndex}`} role="alert">{warning}</p>
                  ))}
                  {line.source.suggestedQuantity === null || line.source.suggestedPrice === null || line.source.suggestedName === null ? (
                    <p className="receipt-uncertain-note">Некоторые значения не распознаны уверенно — проверьте поля перед подтверждением.</p>
                  ) : null}
                </article>
              ))}
            </div>
          ) : (
            <div className="receipt-lines-empty">Пока нет включённых строк. Проверьте OCR-строки ниже и включите те, что были покупками.</div>
          )}

          {excludedLines.length > 0 ? (
            <details className="receipt-excluded-group">
              <summary className="receipt-excluded-summary">
                <span className="receipt-excluded-summary-copy">
                  <strong>Не попадут в историю</strong>
                  <small>Проверьте исходный OCR-текст и добавьте найденные товары вручную</small>
                </span>
                <span className="receipt-excluded-count">{russianCount(excludedLines.length, "строка", "строки", "строк")}</span>
              </summary>
              <div className="receipt-line-list receipt-excluded-list">
                {excludedLines.map(({ line, index }) => (
                  <article className="receipt-line-card receipt-line-excluded" key={line.source.lineId}>
                    <div className="receipt-line-top">
                      <span className="receipt-line-index">{String(index + 1).padStart(2, "0")}</span>
                      <div className="receipt-original-text"><span>Исходная строка OCR</span><strong>{line.source.originalText}</strong></div>
                <button className="receipt-restore-line" disabled={!online || !recognitionReady || confirming} onClick={() => updateLine(line.source.lineId, { included: true })} type="button">Включить</button>
                    </div>
                  </article>
                ))}
              </div>
            </details>
          ) : null}

          {error ? <ReviewError error={error} /> : null}
          {expired ? <div className="receipt-expired-note" role="alert"><TriangleAlert aria-hidden="true" size={18} /> Срок действия черновика истёк. Загрузите чек заново.</div> : null}
          {!online ? <div className="receipt-offline-note" role="status"><WifiOff aria-hidden="true" size={18} /> Загрузка, сохранение и подтверждение требуют подключения к интернету.</div> : null}

          <div className="receipt-actions">
            <p>Будет сохранено: <strong>{russianCount(activeCount, "покупка", "покупки", "покупок")}</strong></p>
            <div className="receipt-action-buttons">
              <button className="button button-secondary" disabled={!online || !recognitionReady || saving || confirming || !dirty} onClick={() => void saveDraft()} type="button">
                {saving ? <LoaderCircle className="spin" size={17} /> : <RefreshCw aria-hidden="true" size={16} />}{saving ? "Сохраняем…" : "Сохранить черновик"}
              </button>
              <button className="button button-primary" disabled={!online || !recognitionReady || saving || confirming || loadingDraft || expired || activeCount === 0} onClick={() => void confirmDraft()} type="button">
                {confirming ? <LoaderCircle className="spin" size={18} /> : <Check aria-hidden="true" size={18} />}{confirming ? "Сохраняем покупки…" : "Подтвердить покупки"}
              </button>
            </div>
          </div>
        </>
      )}
    </section>
  );
}
