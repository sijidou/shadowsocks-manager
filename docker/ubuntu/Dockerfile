FROM ubuntu:24.04
LABEL maintainer="Gyteng <igyteng@gmail.com>"
ARG SS_RUST_VERSION=1.25.0
RUN apt-get update && \
    export DEBIAN_FRONTEND=noninteractive && \
    apt-get install -y --no-install-recommends tzdata iproute2 curl ca-certificates xz-utils git sudo libatomic1 python3 python3-pip shadowsocks-libev && \
    curl -fsSL https://deb.nodesource.com/setup_26.x | bash - && \
    apt-get install -y --no-install-recommends nodejs && \
    ARCH="$(uname -m)" && \
    case "$ARCH" in \
      x86_64) SS_ARCH="x86_64-unknown-linux-musl" ;; \
      aarch64) SS_ARCH="aarch64-unknown-linux-musl" ;; \
      *) echo "Unsupported arch: $ARCH"; exit 1 ;; \
    esac && \
    curl -fsSL "https://github.com/shadowsocks/shadowsocks-rust/releases/download/v${SS_RUST_VERSION}/shadowsocks-v${SS_RUST_VERSION}.${SS_ARCH}.tar.xz" -o /tmp/ss.tar.xz && \
    tar -xJf /tmp/ss.tar.xz -C /usr/local/bin ssmanager ssserver sslocal ssservice && \
    rm -f /tmp/ss.tar.xz && \
    npm install -g shadowsocks-manager && \
    ln -sf /usr/share/zoneinfo/Asia/Shanghai /etc/localtime && \
    echo "Asia/Shanghai" > /etc/timezone && \
    dpkg-reconfigure -f noninteractive tzdata && \
    rm -rf /var/lib/apt/lists/*
CMD ["ssmgr"]
