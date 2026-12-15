# --- Етап 1: збірка JAR-файлу ---
FROM maven:3.9.9-eclipse-temurin-21-alpine AS builder

WORKDIR /build

# Спочатку копіюємо pom.xml і завантажуємо залежності для кешування шару
COPY pom.xml .
RUN mvn dependency:go-offline -B

# Копіюємо вихідний код і збираємо додаток без запуску юніт-тестів
COPY src ./src
RUN mvn clean package -DskipTests -B

# --- Етап 2: runtime-образ ---
FROM eclipse-temurin:21-jre-alpine AS runtime

WORKDIR /app

# Встановлюємо curl для перевірки healthcheck у Docker Compose
RUN apk add --no-cache curl && \
    addgroup -g 1000 appgroup && \
    adduser -u 1000 -G appgroup -D appuser

# Копіюємо зібраний JAR-файл та створюємо директорію для логів
COPY --from=builder --chown=appuser:appgroup /build/target/*.jar app.jar
RUN mkdir -p /app/logs && chown -R appuser:appgroup /app/logs

USER 1000:1000

EXPOSE 4567

ENTRYPOINT ["java", "-XX:+UseContainerSupport", "-XX:MaxRAMPercentage=65.0", "-Xss256k", "-jar", "app.jar"]