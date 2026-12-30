package com.example.expensetracker.purchase;

import com.example.expensetracker.shopping.dto.ShoppingListItemResponse;
import jakarta.validation.constraints.Positive;
import lombok.RequiredArgsConstructor;
import org.springframework.http.HttpStatus;
import org.springframework.http.ResponseEntity;
import org.springframework.validation.annotation.Validated;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestParam;
import org.springframework.web.bind.annotation.RestController;

import java.util.List;

@RestController
@RequiredArgsConstructor
@Validated
public class PredictionController {
    private final PurchasePredictionService predictionService;

    @GetMapping("/purchases/product/{productId}/prediction")
    public PurchasePredictionService.PredictionResult predictNextPurchase(
            @PathVariable @Positive Long productId
    ) {
        return predictionService.predictNextPurchase(productId);
    }

    @GetMapping("/recommendations")
    public List<PurchasePredictionService.PredictionResult> getRecommendations(
            @RequestParam(defaultValue = "true") boolean dueOnly
    ) {
        return predictionService.getRecommendations(dueOnly);
    }

    @PostMapping("/purchases/product/{productId}/prediction/add-to-list")
    public ResponseEntity<ShoppingListItemResponse> addPredictionToList(
            @PathVariable @Positive Long productId
    ) {
        PurchasePredictionService.AddToListResult result =
                predictionService.addPredictionToList(productId);
        return ResponseEntity.status(result.created() ? HttpStatus.CREATED : HttpStatus.OK)
                .body(result.item());
    }
}
