FROM golang:1.21-alpine AS builder

RUN apk add --no-cache gcc musl-dev

WORKDIR /app

COPY go.mod go.sum ./
RUN go mod download

COPY . .
RUN CGO_ENABLED=0 GOOS=linux go build -o /serving-service ./cmd/server

FROM alpine:3.19

RUN apk add --no-cache ca-certificates
COPY --from=builder /serving-service /usr/local/bin/serving-service

EXPOSE 8002

CMD ["serving-service"]
