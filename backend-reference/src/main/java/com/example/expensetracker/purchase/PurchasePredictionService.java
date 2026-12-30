package com.example.expensetracker.purchase;

import com.example.expensetracker.exception.ApiException;
import com.example.expensetracker.product.Product;
import com.example.expensetracker.product.ProductRepository;
import com.example.expensetracker.shopping.ShoppingListService;
import com.example.expensetracker.shopping.dto.ShoppingListItemResponse;
import lombok.RequiredArgsConstructor;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

import java.math.BigDecimal;
import java.math.RoundingMode;
import java.time.Clock;
import java.time.LocalDate;
import java.time.temporal.ChronoUnit;
import java.util.ArrayList;
import java.util.Comparator;
import java.util.List;
import java.util.Map;
import java.util.Optional;
import java.util.TreeMap;
import java.util.stream.Collectors;

@Service
@RequiredArgsConstructor
public class PurchasePredictionService {
    private static final BigDecimal MINIMUM_QUANTITY = new BigDecimal("0.001");
    private static final BigDecimal MAXIMUM_QUANTITY = new BigDecimal("9999999.999");

    private final PurchaseRepository purchaseRepository;
    private final ProductRepository productRepository;
    private final ShoppingListService shoppingListService;
    private final Clock clock;

    @Transactional(readOnly = true)
    public PredictionResult predictNextPurchase(Long productId) {
        Product product = getProduct(productId);
        List<Purchase> purchases = purchaseRepository
                .findByProductIdOrderByPurchaseDateAscIdAsc(productId);
        return calculate(product, purchases);
    }

    @Transactional(readOnly = true)
    public List<PredictionResult> getRecommendations(boolean dueOnly) {
        List<Product> products = productRepository.findAllByOrderByIdAsc();
        Map<Long, List<Purchase>> purchasesByProduct = purchaseRepository
                .findAllForPredictions()
                .stream()
                .collect(Collectors.groupingBy(
                        purchase -> purchase.getProduct().getId(),
                        java.util.LinkedHashMap::new,
                        Collectors.toList()
                ));

        List<PredictionResult> recommendations = new ArrayList<>();
        for (Product product : products) {
            PredictionResult prediction = calculate(
                    product,
                    purchasesByProduct.getOrDefault(product.getId(), List.of())
            );
            if (prediction.status() == PredictionStatus.AVAILABLE
                    && (!dueOnly || prediction.isDue())) {
                recommendations.add(prediction);
            }
        }
        recommendations.sort(Comparator
                .comparing(PredictionResult::predictedDate)
                .thenComparing(PredictionResult::productId));
        return recommendations;
    }

    @Transactional
    public AddToListResult addPredictionToList(Long productId) {
        Product product = getProduct(productId);
        Optional<ShoppingListItemResponse> activeItem =
                shoppingListService.findActiveItem(productId);
        if (activeItem.isPresent()) {
            return new AddToListResult(activeItem.get(), false);
        }

        List<Purchase> purchases = purchaseRepository
                .findByProductIdOrderByPurchaseDateAscIdAsc(productId);
        PredictionResult prediction = calculate(product, purchases);
        if (prediction.status() == PredictionStatus.INSUFFICIENT_HISTORY) {
            throw ApiException.unprocessable(
                    "INSUFFICIENT_HISTORY",
                    "Для рекомендации нужны покупки как минимум в два разных дня."
            );
        }

        ShoppingListService.AddPredictedItemResult result =
                shoppingListService.addPredictedItem(
                        productId,
                        prediction.suggestedQuantity()
                );
        return new AddToListResult(result.response(), result.created());
    }

    private Product getProduct(Long productId) {
        return productRepository.findById(productId)
                .orElseThrow(() -> ApiException.notFound(
                        "PRODUCT_NOT_FOUND",
                        "Товар не найден."
                ));
    }

    private PredictionResult calculate(Product product, List<Purchase> purchases) {
        Map<LocalDate, BigDecimal> quantityByDate = new TreeMap<>();
        for (Purchase purchase : purchases) {
            quantityByDate.merge(
                    purchase.getPurchaseDate(),
                    purchase.getQuantity(),
                    BigDecimal::add
            );
        }

        int purchaseCount = quantityByDate.size();
        if (purchaseCount < 2) {
            return new PredictionResult(
                    product.getId(),
                    product.getName(),
                    purchaseCount,
                    "Для оценки нужны покупки как минимум в два разных дня; "
                            + "приложение не знает, сколько продукта осталось дома.",
                    PredictionStatus.INSUFFICIENT_HISTORY,
                    null,
                    null,
                    null,
                    false
            );
        }

        List<LocalDate> dates = new ArrayList<>(quantityByDate.keySet());
        BigDecimal totalIntervalDays = BigDecimal.ZERO;
        for (int i = 1; i < dates.size(); i++) {
            totalIntervalDays = totalIntervalDays.add(BigDecimal.valueOf(
                    ChronoUnit.DAYS.between(dates.get(i - 1), dates.get(i))
            ));
        }
        long averageIntervalDays = totalIntervalDays
                .divide(BigDecimal.valueOf(purchaseCount - 1), 0, RoundingMode.HALF_UP)
                .longValueExact();
        averageIntervalDays = Math.max(1, averageIntervalDays);

        BigDecimal totalQuantity = quantityByDate.values().stream()
                .reduce(BigDecimal.ZERO, BigDecimal::add);
        BigDecimal suggestedQuantity = totalQuantity
                .divide(BigDecimal.valueOf(purchaseCount), 3, RoundingMode.HALF_UP)
                .max(MINIMUM_QUANTITY)
                .min(MAXIMUM_QUANTITY);
        LocalDate predictedDate = dates.get(dates.size() - 1)
                .plusDays(averageIntervalDays);

        return new PredictionResult(
                product.getId(),
                product.getName(),
                purchaseCount,
                "Оценка основана на прошлых интервалах и количествах; "
                        + "приложение не знает, сколько продукта осталось дома.",
                PredictionStatus.AVAILABLE,
                averageIntervalDays,
                predictedDate,
                suggestedQuantity,
                !predictedDate.isAfter(LocalDate.now(clock))
        );
    }

    public enum PredictionStatus {
        AVAILABLE,
        INSUFFICIENT_HISTORY
    }

    public record PredictionResult(
            Long productId,
            String productName,
            int purchaseCount,
            String reason,
            PredictionStatus status,
            Long averageIntervalDays,
            LocalDate predictedDate,
            BigDecimal suggestedQuantity,
            boolean isDue
    ) {
    }

    public record AddToListResult(ShoppingListItemResponse item, boolean created) {
    }
}
