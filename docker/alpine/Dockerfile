FROM node:26-alpine
LABEL maintainer="Gyteng <igyteng@gmail.com>"
ARG SS_RUST_VERSION=1.25.0
RUN set -ex \
  && apk add --no-cache tzdata iproute2 ca-certificates curl xz \
  && ARCH="$(uname -m)" \
  && case "$ARCH" in \
       x86_64) SS_ARCH="x86_64-unknown-linux-musl" ;; \
       aarch64) SS_ARCH="aarch64-unknown-linux-musl" ;; \
       *) echo "Unsupported arch: $ARCH"; exit 1 ;; \
     esac \
  && curl -fsSL "https://github.com/shadowsocks/shadowsocks-rust/releases/download/v${SS_RUST_VERSION}/shadowsocks-v${SS_RUST_VERSION}.${SS_ARCH}.tar.xz" -o /tmp/ss.tar.xz \
  && tar -xJf /tmp/ss.tar.xz -C /usr/local/bin ssmanager ssserver sslocal ssservice \
  && rm -f /tmp/ss.tar.xz \
  && ln -sf /usr/share/zoneinfo/Asia/Shanghai /etc/localtime \
  && echo "Asia/Shanghai" > /etc/timezone \
  && npm install -g shadowsocks-manager
CMD ["ssmgr"]
