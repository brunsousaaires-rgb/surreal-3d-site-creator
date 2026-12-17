"""Constantes compartilhadas."""
from pathlib import Path

FS = 48000                      # taxa de amostragem de todo o projeto
RAIZ = Path(__file__).resolve().parent.parent
FONTES = RAIZ / "fontes"

# Motor A (MDCT, igual ao viral)
MDCT_N = 2048                   # coeficientes por fatia; janela de 2N = 4096
PASSADAS = (1, 6, 32, 0)        # top-K por fatia e canal; 0 = todas
