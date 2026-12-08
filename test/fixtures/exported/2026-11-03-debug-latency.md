# Latency debugging conversation

User: The chat requests are slow.

Assistant: The bottleneck was the model cache refresh; TTL raised to 300s.