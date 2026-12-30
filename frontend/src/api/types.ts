// Manually maintained from docs/api/openapi.json, OpenAPI 3.1.1, contract 0.1.0.
export type ProductCategory =
  | "DAIRY"
  | "BAKERY"
  | "MEAT"
  | "FISH"
  | "FRUITS"
  | "VEGETABLES"
  | "DRINKS"
  | "SWEETS"
  | "GRAINS"
  | "OTHER";

export type ProductUnit = "PIECE" | "KG" | "LITER" | "PACK";

export interface ProductRequest {
  name: string;
  category: ProductCategory;
  unit: ProductUnit;
}

export interface Product extends ProductRequest {
  id: number;
  createdAt: string;
}

export interface PurchaseRequest {
  productId: number;
  purchaseDate: string;
  quantity: number;
  price?: number | null;
}

export interface Purchase extends PurchaseRequest {
  id: number;
  productName: string;
  price: number | null;
  createdAt: string;
}

export interface ShoppingItemRequest {
  productId: number;
  quantity: number;
}

export interface ShoppingQuantityRequest {
  quantity: number;
}

export interface ShoppingItem extends ShoppingItemRequest {
  id: number;
  productName: string;
  purchased: boolean;
  purchaseId: number | null;
  createdAt: string;
}

export interface CompleteShoppingRequest {
  purchaseDate: string;
  quantity: number;
  price?: number | null;
}

export interface CompletedShopping {
  item: ShoppingItem & { purchased: true; purchaseId: number };
  purchase: Purchase;
}

export interface AvailablePrediction {
  productId: number;
  productName: string;
  purchaseCount: number;
  reason: string;
  status: "AVAILABLE";
  averageIntervalDays: number;
  predictedDate: string;
  suggestedQuantity: number;
  isDue: boolean;
}

export interface InsufficientPrediction {
  productId: number;
  productName: string;
  purchaseCount: number;
  reason: string;
  status: "INSUFFICIENT_HISTORY";
  averageIntervalDays: null;
  predictedDate: null;
  suggestedQuantity: null;
  isDue: false;
}

export type Prediction = AvailablePrediction | InsufficientPrediction;

export interface ErrorResponse {
  code: string;
  message: string;
  fieldErrors: Record<string, string[]>;
}

export type ReceiptImportDraftStatus = "REVIEW_READY" | "CONFIRMED";

export interface ReceiptImportDraftLine {
  lineId: string;
  originalText: string;
  suggestedName: string | null;
  suggestedQuantity: number | null;
  suggestedPrice: number | null;
  suggestedUnitPrice: number | null;
  evidence: string | null;
  validationWarnings: string[];
  included: boolean;
  productId: number | null;
  newProduct: ProductRequest | null;
  quantity: number | null;
  price: number | null;
}

export interface ReceiptImportDraft {
  draftId: string;
  status: ReceiptImportDraftStatus;
  recognitionStatus: "PROCESSING" | "READY" | "FAILED";
  recognitionSource: "GEMINI" | "TESSERACT" | null;
  incomplete: boolean;
  dateRaw: string | null;
  suggestedPurchaseDate: string | null;
  purchaseDate: string | null;
  totalDue: number | null;
  validationWarnings: string[];
  lines: ReceiptImportDraftLine[];
  confirmedAt: string | null;
  expiresAt: string;
}

export type ReceiptNameSuggestionStatus = "PENDING" | "READY" | "FAILED" | "UNAVAILABLE";

export interface ReceiptLineNameSuggestion {
  lineId: string;
  suggestedName: string;
}

export interface ReceiptNameSuggestions {
  draftId: string;
  status: ReceiptNameSuggestionStatus;
  suggestions: ReceiptLineNameSuggestion[];
}

export interface ReceiptImportReviewLine {
  lineId: string;
  included: boolean;
  productId: number | null;
  newProduct: ProductRequest | null;
  quantity: number | null;
  price: number | null;
}

export interface ReceiptImportReviewRequest {
  purchaseDate: string | null;
  lines: ReceiptImportReviewLine[];
}

export interface ReceiptConfirmation {
  draftId: string;
  confirmedAt: string;
  purchases: Purchase[];
}
