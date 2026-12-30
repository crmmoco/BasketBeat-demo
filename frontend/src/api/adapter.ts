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
  ReceiptNameSuggestions,
  ReceiptImportReviewRequest,
  ShoppingItem,
  ShoppingItemRequest,
  ShoppingQuantityRequest,
} from "./types";

export interface BasketBeatApi {
  getProducts(): Promise<Product[]>;
  searchProducts(name: string): Promise<Product[]>;
  createProduct(request: ProductRequest): Promise<Product>;
  getPurchases(): Promise<Purchase[]>;
  createPurchase(request: PurchaseRequest): Promise<Purchase>;
  deletePurchase(id: number): Promise<void>;
  getShoppingItems(): Promise<ShoppingItem[]>;
  getRecommendations(dueOnly?: boolean): Promise<AvailablePrediction[]>;
  getPrediction(productId: number): Promise<Prediction>;
  createReceiptImportDraft(image: File): Promise<ReceiptImportDraft>;
  getReceiptImportDraft(draftId: string): Promise<ReceiptImportDraft>;
  getReceiptImportNameSuggestions(draftId: string): Promise<ReceiptNameSuggestions>;
  updateReceiptImportReview(draftId: string, request: ReceiptImportReviewRequest): Promise<ReceiptImportDraft>;
  confirmReceiptImportDraft(draftId: string): Promise<ReceiptConfirmation>;
  addPredictionToShoppingList(productId: number): Promise<ShoppingItem>;
  createShoppingItem(request: ShoppingItemRequest): Promise<ShoppingItem>;
  updateShoppingQuantity(id: number, request: ShoppingQuantityRequest): Promise<void>;
  deleteShoppingItem(id: number): Promise<void>;
  completeShoppingItem(id: number, request: CompleteShoppingRequest): Promise<CompletedShopping>;
}
