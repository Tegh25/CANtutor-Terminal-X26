"""Tests never call a cloud service, even on a computer whose backend/.env holds a Backboard key."""
import os

os.environ["CUT_LLM"] = "local"
