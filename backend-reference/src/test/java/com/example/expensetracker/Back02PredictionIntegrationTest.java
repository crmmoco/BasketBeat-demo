package com.example.expensetracker;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import io.zonky.test.db.postgres.embedded.EmbeddedPostgres;
import org.junit.jupiter.api.AfterAll;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.boot.test.web.server.LocalServerPort;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.test.context.DynamicPropertyRegistry;
import org.springframework.test.context.DynamicPropertySource;

import java.math.BigDecimal;
import java.net.URI;
import java.net.http.HttpClient;
import java.net.http.HttpRequest;
import java.net.http.HttpResponse;
import java.time.LocalDate;
import java.time.ZoneId;
import java.util.ArrayList;
import java.util.List;
import java.util.concurrent.CompletableFuture;
import java.util.concurrent.CyclicBarrier;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.TimeUnit;

import static org.assertj.core.api.Assertions.assertThat;

@SpringBootTest(
        webEnvironment = SpringBootTest.WebEnvironment.RANDOM_PORT,
        properties = "spring.autoconfigure.exclude=org.springframework.boot.autoconfigure.security.servlet.UserDetailsServiceAutoConfiguration"
)
class Back02PredictionIntegrationTest {
    private static final EmbeddedPostgres POSTGRES = startPostgres();
    private static final HttpClient HTTP = HttpClient.newHttpClient();
    private static final ZoneId MOSCOW = ZoneId.of("Europe/Moscow");

    @LocalServerPort
    private int port;

    @Autowired
    private JdbcTemplate jdbcTemplate;

    @Autowired
    private ObjectMapper objectMapper;

    @DynamicPropertySource
    static void databaseProperties(DynamicPropertyRegistry registry) {
        registry.add(
                "SPRING_DATASOURCE_URL",
                () -> POSTGRES.getJdbcUrl("postgres", "postgres")
        );
        registry.add("SPRING_DATASOURCE_USERNAME", () -> "postgres");
        registry.add("SPRING_DATASOURCE_PASSWORD", () -> "");
    }

    @AfterAll
    static void stopPostgres() throws Exception {
        POSTGRES.close();
    }

    @BeforeEach
    void clearTestData() {
        jdbcTemplate.execute(
                "TRUNCATE TABLE shopping_list_items, purchases, products, users "
                        + "RESTART IDENTITY CASCADE"
        );
    }

    @Test
    void predictionAggregatesSameDayPurchasesAndRoundsBothAveragesHalfUp()
            throws Exception {
        long productId = createProduct("Oat milk");
        LocalDate today = LocalDate.now(MOSCOW);
        createPurchase(productId, today.minusDays(11), "1.000");
        createPurchase(productId, today.minusDays(11), "0.500");
        createPurchase(productId, today.minusDays(7), "2.000");
        createPurchase(productId, today.minusDays(4), "3.000");

        HttpResponse<String> response = get(predictionPath(productId));
        assertThat(response.statusCode()).isEqualTo(200);
        JsonNode prediction = json(response.body());
        assertThat(prediction.path("status").asText()).isEqualTo("AVAILABLE");
        assertThat(prediction.path("purchaseCount").asInt()).isEqualTo(3);
        assertThat(prediction.path("averageIntervalDays").asLong()).isEqualTo(4);
        assertThat(prediction.path("predictedDate").asText()).isEqualTo(today.toString());
        assertThat(prediction.path("isDue").asBoolean()).isTrue();
        assertDecimal(prediction.path("suggestedQuantity"), "2.167");
        assertThat(prediction.path("reason").asText())
                .contains("не знает, сколько продукта осталось дома");

        long highQuantityProduct = createProduct("Bulk flour");
        createPurchase(highQuantityProduct, today.minusDays(2), "9999999.999");
        createPurchase(highQuantityProduct, today.minusDays(2), "9999999.999");
        createPurchase(highQuantityProduct, today.minusDays(1), "9999999.999");
        JsonNode boundedPrediction = json(
                get(predictionPath(highQuantityProduct)).body()
        );
        assertDecimal(boundedPrediction.path("suggestedQuantity"), "9999999.999");
    }

    @Test
    void predictionReturnsInsufficientHistoryForZeroOneOrOneDistinctDate()
            throws Exception {
        long productId = createProduct("Coffee");
        LocalDate today = LocalDate.now(MOSCOW);

        JsonNode noHistory = json(get(predictionPath(productId)).body());
        assertInsufficient(noHistory, 0);

        createPurchase(productId, today, "1.000");
        JsonNode onePurchaseDate = json(get(predictionPath(productId)).body());
        assertInsufficient(onePurchaseDate, 1);

        createPurchase(productId, today, "2.000");
        JsonNode sameDatePurchases = json(get(predictionPath(productId)).body());
        assertInsufficient(sameDatePurchases, 1);

        HttpResponse<String> missing = get(predictionPath(99999));
        assertError(missing, 404, "PRODUCT_NOT_FOUND");
    }

    @Test
    void recommendationsFilterDueByDefaultAndSortByDateThenProductId()
            throws Exception {
        LocalDate today = LocalDate.now(MOSCOW);
        long firstDueProduct = createProduct("First due");
        long secondDueProduct = createProduct("Second due");
        long futureProduct = createProduct("Future");
        long insufficientProduct = createProduct("Insufficient");

        createPurchase(firstDueProduct, today.minusDays(20), "1.000");
        createPurchase(firstDueProduct, today.minusDays(10), "1.000");
        createPurchase(secondDueProduct, today.minusDays(20), "2.000");
        createPurchase(secondDueProduct, today.minusDays(10), "2.000");
        createPurchase(futureProduct, today.minusDays(2), "3.000");
        createPurchase(futureProduct, today, "3.000");
        createPurchase(insufficientProduct, today, "4.000");

        JsonNode dueOnly = json(get("/recommendations").body());
        assertThat(productIds(dueOnly))
                .containsExactly(firstDueProduct, secondDueProduct);
        assertThat(dueOnly.get(0).path("predictedDate").asText())
                .isEqualTo(today.toString());
        assertThat(dueOnly.get(0).path("isDue").asBoolean()).isTrue();

        JsonNode allAvailable = json(get("/recommendations?dueOnly=false").body());
        assertThat(productIds(allAvailable))
                .containsExactly(firstDueProduct, secondDueProduct, futureProduct);
        assertThat(allAvailable.get(2).path("predictedDate").asText())
                .isEqualTo(today.plusDays(2).toString());
        assertThat(allAvailable.get(2).path("isDue").asBoolean()).isFalse();
        assertThat(productIds(allAvailable)).doesNotContain(insufficientProduct);
    }

    @Test
    void addToListAllowsFutureSuggestionAndRepeatPreservesExistingQuantity()
            throws Exception {
        long productId = createProduct("Tea");
        LocalDate today = LocalDate.now(MOSCOW);
        createPurchase(productId, today.minusDays(3), "2.000");
        createPurchase(productId, today.minusDays(1), "4.000");

        HttpResponse<String> created = post(addToListPath(productId));
        assertThat(created.statusCode()).isEqualTo(201);
        JsonNode item = json(created.body());
        long itemId = item.path("id").asLong();
        assertThat(item.path("productId").asLong()).isEqualTo(productId);
        assertThat(item.path("purchased").asBoolean()).isFalse();
        assertThat(item.path("purchaseId").isNull()).isTrue();
        assertDecimal(item.path("quantity"), "3.000");
        assertThat(json(get(predictionPath(productId)).body())
                .path("isDue").asBoolean()).isFalse();

        HttpResponse<String> patched = patch(
                "/shopping-list/items/" + itemId,
                "{\"quantity\":8.125}"
        );
        assertThat(patched.statusCode()).isEqualTo(204);

        HttpResponse<String> repeated = post(addToListPath(productId));
        assertThat(repeated.statusCode()).isEqualTo(200);
        JsonNode existing = json(repeated.body());
        assertThat(existing.path("id").asLong()).isEqualTo(itemId);
        assertDecimal(existing.path("quantity"), "8.125");
    }

    @Test
    void addToListReturnsAnExistingItemBeforeCheckingHistoryAndOtherwiseUses422()
            throws Exception {
        long existingProduct = createProduct("Existing");
        long insufficientProduct = createProduct("No history");
        HttpResponse<String> manualItem = post(
                "/shopping-list/items",
                "{\"productId\":" + existingProduct + ",\"quantity\":7.250}"
        );
        assertThat(manualItem.statusCode()).isEqualTo(201);
        long itemId = json(manualItem.body()).path("id").asLong();

        HttpResponse<String> existing = post(addToListPath(existingProduct));
        assertThat(existing.statusCode()).isEqualTo(200);
        assertThat(json(existing.body()).path("id").asLong()).isEqualTo(itemId);
        assertDecimal(json(existing.body()).path("quantity"), "7.250");

        HttpResponse<String> insufficient = post(addToListPath(insufficientProduct));
        assertError(insufficient, 422, "INSUFFICIENT_HISTORY");
        assertError(post(addToListPath(99999)), 404, "PRODUCT_NOT_FOUND");
    }

    @Test
    void concurrentAddToListCreatesOneActiveItemAndReturnsTheWinner()
            throws Exception {
        long productId = createProduct("Yogurt");
        LocalDate today = LocalDate.now(MOSCOW);
        createPurchase(productId, today.minusDays(4), "1.000");
        createPurchase(productId, today.minusDays(2), "3.000");

        List<HttpResponse<String>> responses = race(
                () -> post(addToListPath(productId)),
                () -> post(addToListPath(productId))
        );
        assertThat(responses).extracting(HttpResponse::statusCode)
                .containsExactlyInAnyOrder(201, 200);

        JsonNode first = json(responses.get(0).body());
        JsonNode second = json(responses.get(1).body());
        assertThat(first.path("id").asLong()).isEqualTo(second.path("id").asLong());
        assertDecimal(first.path("quantity"), "2.000");
        assertDecimal(second.path("quantity"), "2.000");
        assertThat(jdbcTemplate.queryForObject(
                "SELECT COUNT(*) FROM shopping_list_items "
                        + "WHERE product_id = ? AND is_purchased = FALSE",
                Integer.class,
                productId
        )).isEqualTo(1);
    }

    private void assertInsufficient(JsonNode prediction, int expectedCount) {
        assertThat(prediction.path("status").asText())
                .isEqualTo("INSUFFICIENT_HISTORY");
        assertThat(prediction.path("purchaseCount").asInt()).isEqualTo(expectedCount);
        assertThat(prediction.path("averageIntervalDays").isNull()).isTrue();
        assertThat(prediction.path("predictedDate").isNull()).isTrue();
        assertThat(prediction.path("suggestedQuantity").isNull()).isTrue();
        assertThat(prediction.path("isDue").asBoolean()).isFalse();
    }

    private long createProduct(String name) throws Exception {
        String body = objectMapper.writeValueAsString(java.util.Map.of(
                "name", name,
                "category", "OTHER",
                "unit", "KG"
        ));
        HttpResponse<String> response = post("/products", body);
        assertThat(response.statusCode()).isEqualTo(201);
        return json(response.body()).path("id").asLong();
    }

    private void createPurchase(Long productId, LocalDate date, String quantity)
            throws Exception {
        String body = "{\"productId\":" + productId
                + ",\"purchaseDate\":\"" + date + "\""
                + ",\"quantity\":" + quantity
                + ",\"price\":null}";
        HttpResponse<String> response = post("/purchases", body);
        assertThat(response.statusCode()).isEqualTo(201);
    }

    private HttpResponse<String> get(String path) throws Exception {
        return send("GET", path, null);
    }

    private HttpResponse<String> post(String path) throws Exception {
        return send("POST", path, null);
    }

    private HttpResponse<String> post(String path, String body) throws Exception {
        return send("POST", path, body);
    }

    private HttpResponse<String> patch(String path, String body) throws Exception {
        return send("PATCH", path, body);
    }

    private HttpResponse<String> send(String method, String path, String body)
            throws Exception {
        HttpRequest.Builder builder = HttpRequest.newBuilder()
                .uri(URI.create("http://localhost:" + port + path))
                .header("Accept", "application/json");
        if (body == null) {
            builder.method(method, HttpRequest.BodyPublishers.noBody());
        } else {
            builder.header("Content-Type", "application/json")
                    .method(method, HttpRequest.BodyPublishers.ofString(body));
        }
        return HTTP.send(builder.build(), HttpResponse.BodyHandlers.ofString());
    }

    private String predictionPath(long productId) {
        return "/purchases/product/" + productId + "/prediction";
    }

    private String addToListPath(long productId) {
        return "/purchases/product/" + productId + "/prediction/add-to-list";
    }

    private JsonNode json(String body) throws Exception {
        return objectMapper.readTree(body);
    }

    private List<Long> productIds(JsonNode predictions) {
        List<Long> ids = new ArrayList<>();
        predictions.forEach(prediction -> ids.add(prediction.path("productId").asLong()));
        return ids;
    }

    private void assertError(
            HttpResponse<String> response,
            int expectedStatus,
            String expectedCode
    ) throws Exception {
        assertThat(response.statusCode()).isEqualTo(expectedStatus);
        JsonNode error = json(response.body());
        assertThat(error.path("code").asText()).isEqualTo(expectedCode);
        assertThat(error.has("message")).isTrue();
        assertThat(error.path("fieldErrors").isObject()).isTrue();
    }

    private void assertDecimal(JsonNode value, String expected) {
        assertThat(value.decimalValue())
                .isEqualByComparingTo(new BigDecimal(expected));
    }

    private List<HttpResponse<String>> race(
            Request first,
            Request second
    ) throws Exception {
        ExecutorService executor = Executors.newFixedThreadPool(2);
        CyclicBarrier barrier = new CyclicBarrier(2);
        try {
            CompletableFuture<HttpResponse<String>> a = CompletableFuture.supplyAsync(
                    () -> awaitAndRun(barrier, first), executor
            );
            CompletableFuture<HttpResponse<String>> b = CompletableFuture.supplyAsync(
                    () -> awaitAndRun(barrier, second), executor
            );
            return List.of(a.get(20, TimeUnit.SECONDS), b.get(20, TimeUnit.SECONDS));
        } finally {
            executor.shutdownNow();
        }
    }

    private HttpResponse<String> awaitAndRun(CyclicBarrier barrier, Request action) {
        try {
            barrier.await(10, TimeUnit.SECONDS);
            return action.run();
        } catch (Exception exception) {
            throw new RuntimeException(exception);
        }
    }

    private static EmbeddedPostgres startPostgres() {
        try {
            return EmbeddedPostgres.builder()
                    .setPort(0)
                    .setRegisterShutdownHook(false)
                    .start();
        } catch (Exception exception) {
            throw new ExceptionInInitializerError(exception);
        }
    }

    @FunctionalInterface
    private interface Request {
        HttpResponse<String> run() throws Exception;
    }
}
