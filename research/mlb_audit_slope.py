"""Slope of what happened on what we said, in log-odds: 1 = our prices are spread out the right amount, under 1 = too spread out."""
import numpy as np
def slope(p, y):
    p = np.clip(p, 1e-4, 1 - 1e-4); X = np.column_stack([np.ones(len(p)), np.log(p / (1 - p))]); b = np.array([0., 1.]); y = y.astype(float)
    for _ in range(8): q = 1 / (1 + np.exp(-X @ b)); H = (X * (q * (1 - q))[:, None]).T @ X; b = b + np.linalg.solve(H, X.T @ (y - q))
    return b[1], np.linalg.inv(H)[1, 1] ** .5
