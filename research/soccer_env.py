"""Which league the soccer research runs on: SOC=epl python3 research/soccer_goals.py (default MLS).
CACHE: the league's crawl and rows. OUT(name): where its fitted model lives, e.g. soccer/epl-goals-model.json."""
import os
ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
LG = os.environ.get('SOC', 'mls')
CACHE = os.path.join(ROOT, 'research/.cache/soccer', '' if LG == 'mls' else LG)
OUT = lambda name: os.path.join(ROOT, 'soccer', name if LG == 'mls' else f'{LG}-{name}')
