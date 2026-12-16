FROM ubuntu:24.04
LABEL maintainer="Gyteng <igyteng@gmail.com>"
RUN apt-get update && \
    export DEBIAN_FRONTEND=noninteractive && \
    apt-get install -y --no-install-recommends tzdata iproute2 curl ca-certificates git sudo libatomic1 shadowsocks-libev && \
    curl -fsSL https://deb.nodesource.com/setup_26.x | bash - && \
    apt-get install -y --no-install-recommends nodejs && \
    git clone https://github.com/gyteng/shadowsocks-manager-tiny.git /ssmgr && \
    ln -sf /usr/share/zoneinfo/Asia/Shanghai /etc/localtime && \
    echo "Asia/Shanghai" > /etc/timezone && \
    dpkg-reconfigure -f noninteractive tzdata && \
    rm -rf /var/lib/apt/lists/*
CMD ["node", "/ssmgr"]
