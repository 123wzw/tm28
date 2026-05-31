FROM node:20-alpine AS angular-builder

WORKDIR /app

COPY package.json .
RUN npm install

COPY . .
RUN npm run build -- --configuration production

FROM node:20-alpine AS dag-editor-builder

WORKDIR /dag-editor

COPY dag-editor/package.json .
RUN npm install

COPY dag-editor/ .
RUN npm run build

FROM nginx:1.25-alpine

COPY --from=angular-builder /app/dist/geospatial-etl/browser /usr/share/nginx/html
COPY --from=dag-editor-builder /dag-editor/build /usr/share/nginx/dag-editor
COPY nginx.conf /etc/nginx/conf.d/default.conf

EXPOSE 80

CMD ["nginx", "-g", "daemon off;"]
