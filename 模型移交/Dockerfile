# 词块随身记手写识词服务 · 云端镜像
# 构建上下文：模型移交/ 目录
#   docker build -f Dockerfile -t cizhuhui-ocr .
# 微信云托管：Dockerfile 路径填 模型移交/Dockerfile，构建目录填 模型移交
# 注意：上传任务/识别任务状态保存在进程内存中，云托管必须保持「最小实例 0、最大实例 1」。
# 不要设置 OCR_DEV_ALLOW_ANONYMOUS（该开关只允许本机回环地址，线上设置了会拒绝启动）。
# pillow 13.0.0 修复了 12.3.0 的已知安全公告，但要求 Python >=3.11；12.x 没有面向 3.10 的已修复版本。
# torch 2.4.1 / torchvision 0.19.1 / numpy 2.2.6 均提供 cp311 wheel，因此基础镜像同步升到 3.11。
FROM python:3.11-slim

ENV PYTHONUNBUFFERED=1 \
    PIP_NO_CACHE_DIR=1 \
    PIP_DISABLE_PIP_VERSION_CHECK=1

WORKDIR /app

# 先装 torch 的纯 Python 依赖和 pillow/numpy（走 PyPI），再单独装 CPU 版 torch 本体。
# 不拆开装的话，pip 会在 pytorch 的 CPU 源里解析 sympy/jinja2 等副本，命中残缺元数据导致构建失败
RUN pip install --no-cache-dir \
        filelock typing-extensions sympy networkx jinja2 fsspec \
        pillow==13.0.0 numpy==2.2.6 \
    && pip install --no-cache-dir --no-deps --index-url https://download.pytorch.org/whl/cpu torch==2.4.1

COPY 代码/serve.py /app/serve.py
COPY 代码/src /app/src
COPY 模型/word_ctc.pt /app/model/word_ctc.pt
COPY 词表 /app/lexicons

# 模型权重完整性校验：构建时若权重被替换/损坏会直接失败
RUN echo "6fcf2c9978d232b5607f01217dfed41afee0ae4ea6dc2070a64e8474bac7997d  /app/model/word_ctc.pt" | sha256sum -c -

ENV OCR_HOST=0.0.0.0 \
    PORT=8080 \
    OCR_DEVICE=cpu \
    OCR_MODEL=/app/model/word_ctc.pt \
    OCR_LEXICON_DIR=/app/lexicons

# 以非 root 用户运行，降低容器被攻破后的影响面
RUN useradd --create-home --uid 10001 appuser
USER appuser

EXPOSE 8080

HEALTHCHECK --interval=30s --timeout=5s --start-period=20s --retries=3 \
    CMD python -c "import urllib.request; urllib.request.urlopen('http://127.0.0.1:8080/api/health', timeout=3)" || exit 1

CMD ["python", "serve.py"]
