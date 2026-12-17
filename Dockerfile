# Imagen de producción de Luminar. Construye en una imagen con herramientas de compilación (por si algún módulo nativo las
# necesita) y ejecuta en una imagen ligera, con un usuario sin privilegios.
FROM node:22-bookworm AS dependencias
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci --omit=dev

FROM node:22-bookworm-slim
ENV NODE_ENV=production
WORKDIR /app
COPY --from=dependencias /app/node_modules ./node_modules
COPY . .
USER node
# La plataforma suele indicar el puerto con la variable PORT; si no, 5000.
EXPOSE 5000
HEALTHCHECK --interval=30s --timeout=5s --start-period=40s --retries=3 \
  CMD node -e "fetch('http://127.0.0.1:'+(process.env.PORT||5000)+'/healthz').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))"
# Sin shell de por medio, para que la señal de apagado (SIGTERM) llegue directo a Node.
CMD ["node", "server.js"]
