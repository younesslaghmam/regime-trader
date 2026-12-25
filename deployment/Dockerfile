FROM python:3.12-slim
ENV PYTHONUNBUFFERED=1 PYTHONDONTWRITEBYTECODE=1
WORKDIR /app
RUN pip install --no-cache-dir 'requests>=2.32,<3' \
    && groupadd --gid 10001 monitor \
    && useradd --uid 10001 --gid 10001 --no-create-home monitor \
    && mkdir -p /data \
    && chown 10001:10001 /data
COPY cloud_monitor.py /app/cloud_monitor.py
USER 10001:10001
ENTRYPOINT ["python", "/app/cloud_monitor.py"]
CMD ["--state", "/data", "--interval", "60"]
