package com.example.expensetracker.shopping;

import jakarta.persistence.LockModeType;
import org.springframework.data.jpa.repository.Modifying;
import org.springframework.data.jpa.repository.JpaRepository;
import org.springframework.data.jpa.repository.Lock;
import org.springframework.data.jpa.repository.Query;
import org.springframework.data.repository.query.Param;

import java.math.BigDecimal;
import java.time.LocalDateTime;
import java.util.List;
import java.util.Optional;

public interface ShoppingListItemRepository
        extends JpaRepository<ShoppingListItem, Long> {
    List<ShoppingListItem> findAllByOrderByPurchasedAscCreatedAtDescIdDesc();

    boolean existsByProductIdAndPurchasedFalse(Long productId);

    Optional<ShoppingListItem> findFirstByProductIdAndPurchasedFalseOrderByIdAsc(
            Long productId
    );

    boolean existsByPurchase_Id(Long purchaseId);

    @Lock(LockModeType.PESSIMISTIC_WRITE)
    @Query("select item from ShoppingListItem item where item.id = :id")
    Optional<ShoppingListItem> lockById(@Param("id") Long id);

    @Modifying(flushAutomatically = true)
    @Query(value = """
            INSERT INTO shopping_list_items
                (product_id, quantity, is_purchased, created_at)
            VALUES (:productId, :quantity, FALSE, :createdAt)
            ON CONFLICT (product_id) WHERE is_purchased = FALSE DO NOTHING
            """, nativeQuery = true)
    int insertActiveIfAbsent(
            @Param("productId") Long productId,
            @Param("quantity") BigDecimal quantity,
            @Param("createdAt") LocalDateTime createdAt
    );
}
