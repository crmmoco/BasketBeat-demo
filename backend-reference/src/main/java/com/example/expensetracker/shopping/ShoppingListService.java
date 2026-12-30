package com.example.expensetracker.shopping;

import com.example.expensetracker.exception.ApiException;
import com.example.expensetracker.product.Product;
import com.example.expensetracker.product.ProductRepository;
import com.example.expensetracker.purchase.Purchase;
import com.example.expensetracker.purchase.PurchaseRepository;
import com.example.expensetracker.purchase.dto.CompleteShoppingRequest;
import com.example.expensetracker.purchase.dto.PurchaseResponse;
import com.example.expensetracker.shopping.dto.CompletedShoppingResponse;
import com.example.expensetracker.shopping.dto.ShoppingListItemRequest;
import com.example.expensetracker.shopping.dto.ShoppingListItemResponse;
import com.example.expensetracker.shopping.dto.ShoppingQuantityRequest;
import lombok.RequiredArgsConstructor;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

import java.math.BigDecimal;
import java.time.Clock;
import java.time.LocalDate;
import java.time.LocalDateTime;
import java.util.List;
import java.util.Optional;

@Service
@RequiredArgsConstructor
public class ShoppingListService {
    private final ShoppingListItemRepository shoppingListItemRepository;
    private final ProductRepository productRepository;
    private final PurchaseRepository purchaseRepository;
    private final Clock clock;

    @Transactional
    public ShoppingListItemResponse addItem(ShoppingListItemRequest request) {
        Product product = productRepository.findById(request.getProductId())
                .orElseThrow(() -> ApiException.notFound(
                        "PRODUCT_NOT_FOUND",
                        "Товар не найден."
                ));
        if (shoppingListItemRepository.existsByProductIdAndPurchasedFalse(product.getId())) {
            throw ApiException.conflict(
                    "ACTIVE_ITEM_EXISTS",
                    "Для этого товара уже есть активная позиция."
            );
        }

        ShoppingListItem item = ShoppingListItem.builder()
                .product(product)
                .quantity(request.getQuantity())
                .purchased(false)
                .createdAt(LocalDateTime.now(clock))
                .build();
        return toResponse(shoppingListItemRepository.saveAndFlush(item));
    }

    @Transactional(readOnly = true)
    public Optional<ShoppingListItemResponse> findActiveItem(Long productId) {
        return shoppingListItemRepository
                .findFirstByProductIdAndPurchasedFalseOrderByIdAsc(productId)
                .map(this::toResponse);
    }

    @Transactional
    public AddPredictedItemResult addPredictedItem(Long productId, BigDecimal quantity) {
        int inserted = shoppingListItemRepository.insertActiveIfAbsent(
                productId,
                quantity,
                LocalDateTime.now(clock)
        );
        ShoppingListItem item = shoppingListItemRepository
                .findFirstByProductIdAndPurchasedFalseOrderByIdAsc(productId)
                .orElseThrow(() -> new IllegalStateException(
                        "Active shopping item was not present after insert"
                ));
        return new AddPredictedItemResult(toResponse(item), inserted == 1);
    }

    @Transactional(readOnly = true)
    public List<ShoppingListItemResponse> getAllItems() {
        return shoppingListItemRepository
                .findAllByOrderByPurchasedAscCreatedAtDescIdDesc()
                .stream()
                .map(this::toResponse)
                .toList();
    }

    @Transactional
    public void updateQuantity(Long id, ShoppingQuantityRequest request) {
        ShoppingListItem item = findLockedItem(id);
        if (item.isPurchased()) {
            throw ApiException.conflict(
                    "ITEM_ALREADY_COMPLETED",
                    "Количество завершенной позиции нельзя изменить."
            );
        }
        item.setQuantity(request.getQuantity());
        shoppingListItemRepository.saveAndFlush(item);
    }

    @Transactional
    public void deleteItem(Long id) {
        ShoppingListItem item = findLockedItem(id);
        shoppingListItemRepository.delete(item);
        shoppingListItemRepository.flush();
    }

    @Transactional
    public CompleteResult complete(Long id, CompleteShoppingRequest request) {
        ShoppingListItem item = findLockedItem(id);
        if (item.isPurchased()) {
            if (item.getPurchase() == null) {
                throw ApiException.conflict(
                        "LEGACY_COMPLETED_ITEM",
                        "Старая завершенная позиция не связана с записью истории."
                );
            }
            return new CompleteResult(toCompletedResponse(item), false);
        }

        validatePurchaseDate(request.getPurchaseDate());
        Purchase purchase = Purchase.builder()
                .product(item.getProduct())
                .purchaseDate(request.getPurchaseDate())
                .quantity(request.getQuantity())
                .price(request.getPrice())
                .createdAt(LocalDateTime.now(clock))
                .build();
        Purchase savedPurchase = purchaseRepository.saveAndFlush(purchase);
        item.setPurchase(savedPurchase);
        item.setPurchased(true);
        ShoppingListItem savedItem = shoppingListItemRepository.saveAndFlush(item);
        return new CompleteResult(toCompletedResponse(savedItem), true);
    }

    private ShoppingListItem findLockedItem(Long id) {
        return shoppingListItemRepository.lockById(id)
                .orElseThrow(() -> ApiException.notFound(
                        "SHOPPING_ITEM_NOT_FOUND",
                        "Позиция списка не найдена."
                ));
    }

    private void validatePurchaseDate(LocalDate purchaseDate) {
        if (purchaseDate.isAfter(LocalDate.now(clock))) {
            throw ApiException.validation(
                    "purchaseDate",
                    "Дата покупки не может быть в будущем."
            );
        }
    }

    private CompletedShoppingResponse toCompletedResponse(ShoppingListItem item) {
        Purchase purchase = item.getPurchase();
        return CompletedShoppingResponse.builder()
                .item(toResponse(item))
                .purchase(PurchaseResponse.builder()
                        .id(purchase.getId())
                        .productId(purchase.getProduct().getId())
                        .productName(purchase.getProduct().getName())
                        .purchaseDate(purchase.getPurchaseDate())
                        .quantity(purchase.getQuantity())
                        .price(purchase.getPrice())
                        .createdAt(purchase.getCreatedAt())
                        .build())
                .build();
    }

    private ShoppingListItemResponse toResponse(ShoppingListItem item) {
        return ShoppingListItemResponse.builder()
                .id(item.getId())
                .productId(item.getProduct().getId())
                .productName(item.getProduct().getName())
                .quantity(item.getQuantity())
                .purchased(item.isPurchased())
                .purchaseId(item.getPurchase() == null ? null : item.getPurchase().getId())
                .createdAt(item.getCreatedAt())
                .build();
    }

    public record CompleteResult(CompletedShoppingResponse response, boolean created) {
    }

    public record AddPredictedItemResult(ShoppingListItemResponse response, boolean created) {
    }
}
