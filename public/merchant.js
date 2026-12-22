'use strict';
/* وصلني — حساب المتجر: موافقة الطلبات أولاً، تحضير، قائمة وصور من الاستوديو */
(() => {
  const T = window.Taxi;
  const { $, esc, fmt, fmtNum, fmtDateTime, icon, toast, api, session } = T;
  T.hydrateIcons();
  T.bindInstallGuide({
    appName: 'وصلني متجر', icon: '/icons/merchant-192.png',
    colorDesc: 'بنفسجية بحقيبة ذهبية', buttonSelector: '.install-merchant-btn',
  });

  /* v130: نغمة البيانو 11 المعتمدة لطلب التاجر الجديد داخل التطبيق أيضاً */
  const merchantRing = T.createAlertRingtone({
    notes: [523.25, 659.25, 783.99, 1046.5, 783.99, 1046.5], step: 0.2, interval: 2200,
  });
  const S = { token: null, merchant: null, sources: [], orders: [], sales: null, socket: null, seenPending: new Set(), itemCtx: null, sourceCtx: null, orderFilter: 'all', reportPeriod: 'week', report: null, reportLoading: false };
  /* v132-merchant-clay-art:start */
  const MERCHANT_CLAY_ART = {"store": "data:image/webp;base64,UklGRlAFAABXRUJQVlA4IEQFAADQLACdASq0ALQAPm00k0ckIyQhKhRKwIANiWcDv02PdGB6B9wc6+yRscYXP5GIMIReEjuDKu9ej6lVZJqBvqwX5e+fjI0kVjb+ooVcR7p9XQ2K//OAXd0iAVs+nLGg3Af7WzaB7pvEt746tB4q8I0ogt60Eu5+2zhBBxjA+adWCM+HBOS8bnkdf5s21WSNBHOIZHVU9rBswcsnhbGYFpc73abqDEpZc1acNI6Zudg2uBONzWunU3/1vCZcPxrr5t4hYbTw57+6mOX/6zvdT3SZoykKQJoFtGN/Hi7DD3/TZgeRLqJKF/DUA+j5554xnjbq4tBIKrE1m29FysHTTHWk5Zf6wSMYEYGlIZwRWh8EFBRQzQDGg4RKHMfLdXdaKB4N7T0wCSgkgqzMVHZvX3d95qYZveYMhMuQ5JFHR5Vvg3mR75XiIAQT3PzdYfVllD0Ze/wHzEUjiWPh6di9poK3RfpNbcOGpeRxJ2JqyVgAAP75yDrySWnLSKNl8OOdbky9X9H3+erg9qKePJid34ChkDpQApmJfYYxJAGvsAT/7cPFiWWaynmcxwq8XBaOC14A/t+OS0G5k81QJRjbOH4PbjLRw7CF/8m/PfnX52ovBwFOdGVkVMPAP17Yh/llSvETgoJr1mIsrFPOT8hJ5aHEET6UPUm1e0dAP3hUx2rWPRatHgSgThjq5w6xDsDDOmS/5YV6UsRrspB6/XxJpUt4I4he0NWtD5fLgtPRmZXUy5dLwsgjG3xbtL/oVdlxmLhrChCUtZCnXTpIC4jngMTaljPOcrLbRVR+42bas8kilZphEgukWHha2LGwZAOEK3JDRg0dhFGA+KCJvxutLnuP5GUCnXVBltEuDotMRuV/UCbvOMAjCKMuIIfm5UB6UhnLyZ2all/8dnk5B0iRV2C7OWG3DO2mRbSppbXh18Nd1PIF8W/QIN+XPpgwWOZQM/grCtLhU1baeuOUMzt1Yysf/XBcwryirpNi+0767ClTza2/+3DeUdU/APcSsQrhSZM810Y15BhptsUeKtm/2p9lnjX57vvs8jeuc0x7xHCkfay6KZCrqaU5LRj13rNxccqZfw54KczF8Yccc9xUkhnMapat25e8q8bmG+lmaJc6UC5HUFGIpoBHD1lG/0oLAXfNQ7CSZmL2LylAqONDwhLIhZFxwZ24vDAgXYFm0F9msW5LWuMn0qZ5Nj5Sc6RaZqgPzhE8LFPG86UPRo6cU5W+u0JEwkxnRP3zO/1bPxL0jKLcjOf2ISqFlwtEW+GCOVUTFudGZ+xFMbzqgkbeLxLTMosjAZKYIrDlnYgP/fX/oVJBrLyx2WKdBxxgn8FAh3brKl1pILkq3BUMAX58+iY3QCw3RbwGzqApdhrEWdRYpwpMax62ZP+ABLJmq9QcSX6tU2wUsNMnPyOb+P7dKmq7evtd7m4sA9XxI9plsRu1oKtFB7gRmVz8pK7f7qKavNccOtEhyJ4QCr4FBoHxv1j1Q2M9RDtjEVLbr0Jfj/jNn3eB7jV0O1rr1x7KeHSMDiU2DU/uHz46E2v590ujduP5JjtzdgOWUZ7t0r8KxNyJrVbn/8j2k+pVtyFA5IOzpnt7LSaeGcNd3fFptOvWb4s7x1w4odQOh1Mcl7VSQHDvbWlWmK0A6Il6LDwT4Frn9Eorn5/WIAz5s2PhpCwFIr9ntQnoW9nt0ZuoOmI01lzLvI12jfdnl/UgLXscAXeF7icjX6fb122cMBXvuRFV6+jHYVCwrKIN8NOXSmWD9+a/Hd/pyEIdX6Wq7hzMTBZ1Q4xpAAAA", "preparing": "data:image/webp;base64,UklGRjoEAABXRUJQVlA4IC4EAADQIgCdASq0ALQAPm02lEgkJiajp9LJGNANiWduu8DN/mNqDrtyVBWnp8ntGy6pXa7EL8n+hNs6RkCobMCX8yT+o+NeW4pgnxc6aefkOElA1nKGHTq77TouN+w2ifcWPnkP9+jRCxd3jtO35jdeDJYxLlnf0XuyQnrHntCb4J3fIMxDYO4hDfl8mkV4DjSlQ8MvV2kLjoN5AygVeWTMXcmboukZSc/1Wpaj6rk75dUEckK61OwawjBZG7kVfgu1sMyDdIAI5Fctbn+Hod8LRILlb/nPQ5J4sLzMQEmbMF99YpjO6e2XVT8/CwKcCZfshaXQoqtligPZMo8239YRnB/s3Zzw3WS5Rb7rne7CfWoZIEfjnSMFjP2uKBo4f7qtAAD++XL4HVtlAnnI/d9XAX5FYTEbC9gwBDXU8fJpocXeXN2OJkJ5DJEfrEJBBAGL5CK4zUYP3QOAaQ6M1jBg62GBcyDcFNGbIgYPZh2M+C6fb7/fzGuEtDOLGm+zpRQX1fx1RtQYiKpl7goabR2AZr6ObAWKYzlHZYm6Qb+tP/CxWjSHc8Yqjdb5NAwT6l0NdOm31Lmfxdzdv1swiYflDGE2HFy75prV4M0TqmKkK7EIAkTEHdfq/Jc26yryoFYEI/s1TcsNWFBWP3RWhChhvHifI+qSPeIG0+gHT9TtJGWsJ6NP2KBKPsLJPX8dWgl7Hn2wucDOqz7dkmn0ruiHxPWKOUOvElo6VdTtiN1E+9YG4Wbv7YucBjUtlVd/mTilphYCihE0Bj/PDxeK0nepTKeMTXJpEsu3T1b3AR6sd3DbcU2fsAU98Fw/nCfxuSAz0oBCdbf4Ro/FwxDUxW60wTqYfzcgU539gZCVqj21Nr31DokOzsVzcK3J4ywpnSTLMyGFtnchO76mvVqaEAg9mIIcBn6lQIdrykFq8tPVWNb95u4ylipl1zshZPUFCR7Xqjc+lfbzq14pk4eIGIlzFn+1UI5tajUcKZa5fX9zNkeA3rcsINkG/fDvR1yI/GnRtJMtOhBOEakGYF76rUJBd11ReZAoljfnG3GS9rr2Luv1yx62VvUs0hnByG6+lR7qyptGa8gxuYiOW99v29SQUyu9e1NALw+PdmFWL3mCSua/pvjBp+C04uolV9ApjtrMXF/fgop5w0DQsJo0iTv/YDTruU6WonYjT2F9ruSJ02ttousQauBfibHbVi0kU5xKN5U1wDljlI+dXvuvYxalC0e9UbZLnaKDpaXbE3pgUvHXGHs7fEUkdceVjnxKwb+OOXpInOblsa+St1UrNb/JROhpvk+cEVbACL9ya/Pn5qAHqRvY15RrFFkfnjrUxNVQ6c7v8qXHGzqqznhN0cNjupcyERx8jUKNUJmn/CpIXCNcSKPul4MCFPHZB/cRoI5URtc11M7oMlWWdv7qbTWwAA==", "ready": "data:image/webp;base64,UklGRnIEAABXRUJQVlA4IGYEAADQJgCdASq0ALQAPm00lEekIySpKHPJgSANiWdu3r5N5IRcwEF0SkBUdFY5kuF/MtCdETePX9osB7UWDBPZHXdKSyBm6B3WyrrKlFgO0sClutq2uWB/L4psWHULoYyWJxpR3EewzqOy6wtbnTjBdRykvoi3xj+sUXpkoad/DHzYa+clJ2ou6k9lCdsWUMI9gOPRn9jMph+QkpM9udmYFIcEl8MijFoUpySKDHsyjHKnIrh+DOTQ/+sWmJEte43URDXjbwWHkDHJpbcOwHI8YWtiANVYU3AxwqUV38s89mGNNBhwvUIAkwFoRYmPPbBQrephdgkwV35LjAUDVgFJ0bHPUy7MSQJsuhglGb7jbvinhqQFRXioV05jHlz5Voy0Vzaa/vlbvRDyAaR/VUMt9Jx31sJQUvy+68Uhn0edRBoAAP75Kuwm7DvrSHSugkKnEQq+7TbGs0kBbFuDlw81ZsNfpOzwRBl65RsGXUqQqw/X0d1iaTr7q8xAKUUUJN4cvSbuHISpuPnMrNvX7iCbPLMwuOCMX7OyWBnYAwQ7tO71fIUeGHev0DC6vl+jkDJJ89Vaa7xlFaXwLnZ+Xq1G1lYphWA4Uq4/oLsKpmlvvcgUSqxwIq+05kRvgStI7qsgSC6nIsGUwaPqZ3+z7YX0Ihozt1b75cAJg6dYCo0imJxwduxUWIWyUU+SPrpN9yW+hQ1GX7R8OcssBbp4ZbPZQFJopdXdJ30NQkVFeKMabAL651f4oCw7RLAULxV48yFPJFAlPLDsL392ADjT/+HBjCRJVgUCq0QJ1wg32Ym7sIHp0KG9lhqgj+38PxuNNIw2/T30VxAaecdoGn2JSoFA1RnvCRoGI+WkLGMO+MH4cPfLHfHGAI2vkBrxxSDMaF+Hwbf/PeMnDbcpTgNBVPPIduaZBGFF9HEhELZLuAnbZfSiwbs6WTdFSKZGpizVsDi2CS6PEPVC24bj8FjtZD2WK7idyhkO8BkpBbdqIVFPAPtWumkNl/ARXQiVxgMwruqTEJhvXU0fUhAhs1iKPPgohunJ0n/j7hTGY4RJy6scYk6ZI8sVFF1TRsdm/OPA+slBouWZ2RI+097aRn+38cJDnDeQueUJScxkA8VyV/dfwkrLInDU+VBfDmisJnGsV411JQLH0ykeZyGbngfzULMA6vc+ew1qLZMu1szNgAxs5MgRw6uK75WmPA+KRxG8fqtb93cBH9upll8XU2zaXZ+L//a+FqcdsESkjf8O978P4SFKUxwQ8rFj1tmaBRg5rB4nuC3qk1cgm37KVbAiHjwwyzeqiHJPhvTBbyHnhrNJGdHXoLPK/sWy4IEQK8iowxnZlAlbgpmkLV4UVD0Xm+v86qkoy0TnOVKlRk6juoSobjU4a07JBdkwk/gyjB1wqO/dIxV+/9CxMZL482d3LOuN5uMob7T8ALBaMHEPugx4dFT3sJz5kCONW7ucbtEhGMxYExYIDmQ9YADxh3eZzTQKDTQzLVyqCAAA", "delivered": "data:image/webp;base64,UklGRqwFAABXRUJQVlA4IKAFAAAwLACdASq0ALQAPm00lUekIyIhKZO4yIANiWcD1l52BxtuuhvN6EfDFpWNRjN0GDC8iJLBGnqlI8OSKJiI8sbIfdmvvS1BsAN4zaUgPyTm1nHtKQPyJscLEC2xUeOvyotoQyVh8msaJhq2rk5ZiA4dopF8YFGGYLyQcJX+QNdk6xuLOvtYyUSs9lDkjTglrqHg/v1DjcucMmCLQ3kcoitf6yFujuRr0iiN4sSDdjiHi+WCplqHqpImEtocg67HnphiDSAqJW3ppc3j15cdh7EhAG8BNk4PtFyR/Qxj47CetabzcARhbx/g0PkYmb4U1rnptiDTMCyMGPic1UJMa0qIguOFHzdwSBoydaPOfSFN956+FUWMFWTa5Th1MxieIWTlqX1WTxC/0fTvMCw5NxVpkyf1Hp+QJbkoR0Un+pGY2T0Q2HdPdo0CCLxOXPr7qaAi39kPoJsjBDSyF0rGZcK7j5W6HJfMD6sdAAD++nCDLpS1CeCn40TXfw9HeFyfYryBQQ8yOQdaBNp4XCFZL7t5ZBb/tLLLQkp3r9pnM5Z/YmkvhirM1ZqkLh+64AKJgUwns1WrReI4JTmgK/Fx7X4XKstJpqYoUefih49m/t+hT0NY2WyAbrALjRXd28sKUDHGkE1A4ZqgFaaHjJuN7H/x2Kd32E7dlO0noWD0bnGPOOV0tiOJD+BoOytjODEYfdcUqMim1Y90yh9VgCnmhq35tsVUOuSYnrDkr+173Gy0nSE5bKqYmHgbeOkxw0ToPZNCMyT1WP2C3D1mcuBDAYxzDgv7+ZM6ybvZR5GUfbtwUuXc+FT/N9+8FzIQM0pFDy3rEQ7vx7JPwIhpOqWQKyPO7FlGXXpEgzLhO7ny0u20GasIJLC5805bNU6CfRxwNKYcor4tD+NA2a4luUSUJYzp0SGKaPsGKqFXvNaDRZBkhyz911yN41IuMlY5mSO+Ow41/+xYStvhuq/tiBpDLfYwp+T9wTcplX3KBLCVi1Zv6S770NQ+oD8FT2aY1pNR2ZizyXQ/3xdWl/KN0y30tvbp8miitu4gEcrxXggs11pFd+ws3AzIeQCiTy/w9d0UuimPmsdsAGcDuHkDJj44uOypFbHOE8qB9iywWYnCj9zUL7JZaWzKTPN3XzMq1sQMAqcwAvnnlX5kaXVYFzOEwBIyj3RUpCa4eS7rPNj6jLhc9pwwwc+sWOKLakCrhgkpg8ZhTbn/Cciw8BRXLkTxXAc6aCQFYaoMlTq8RffhWEwbaxCtRS4OOCO5KO3l4np359ns2zM3fyyT5i3wqDmFPyxz1yVbhLdCc8r3++IAFI/JkAN4kcAyeYd6OKk+7nsc+GajGFNqL5yhlZYrkKwOrlgFYQqCpRaEy0QHEawL3NQsJbemlo3OaFtr6M/R8p7QswfPrGublsHGxk056jO2fBbnXHm/Njb4/VlVLGfK8LuBL51WqRVjbb2/mDH/9PYyC+IiDJYgbzl9z8+y7DxQVVh6Futegl/I9MBS1AUPi2Do/Q50EWPNNTT0dYgjGqSCKAJPgQ2lGQlgxVPxE4952u2lwT4qSlnkZn9dhLPpi75ouzz8mLP8F8GZP6UJ6WldnOc2rjQRouAKr1nOV0BWO7oFsLmSUFarAfm8FSdbTtKfv+f+XHrWQ7gJx0sMu6mDOEULMwIdHJOtJCLum5TFX+jef7eI+FbZJmiRnByLu1Yl4wOzNAG/zhNmVb1NHmgvRIejRZKa8f0rlDvHyFfjO7QXVbzwiWjgksTekxN1BvnUdhjVkWlpE4OXnUw1R1rwC3WHfXvbTnyjW/s6NpBCY//YCiEm/fq4SieGBemNLDy07cMH8DEVE6wbfJeBbFDlCvi3Yb7b4FP8L+zMre9TRowKj6OC3iuIQP+NUFTQ56vA0CmM9S3B+RxN7+rYWgAAAAA=", "products": "data:image/webp;base64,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", "orders": "data:image/webp;base64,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", "reports": "data:image/webp;base64,UklGRmAEAABXRUJQVlA4IFQEAADwJgCdASq0ALQAPm00k0ckKKahKPbK2RANiWdudbLN8pNRE65vb3DryH97V9PXTdyN0Nz0jj3c00MqbN8Vxyfx/tr6NozhLnrA3JBLWhFe0/bAypBiinl4y/ktFprG3FCkbhclrIT7rmKyjom7nTnfceMxkOeZDAamWDV9oo0KJYrgf7GTMOdOQv0obArWhLLSgry80jsOBFqRI23AQs9ltruAKBas2UQgTpPETrqg6iE6LGC9JV7a3CJPqrrQNdyrPsuMGk7We9YUpJ5rgdwXEuAmh/wZzyY7n4MCJWqv0I1CTSRNY22WLZQjCLFpeOB2JrFIg3BtZNdbyxNzW2QVyw0SWuWWJYkLLZ3bKYPTuJtNxmOdrCYNCCq8d5zfs1Dd3rCM3fmWYi9Xk8sd/Aa2xnP3DjTeqt0PhuHw296FQAD++xb7jZMFFDCm9GBxsKZkPssupHQvlzWin0h50KqO4mNE1QQNmhj1wgML31maCz94dTFq7pJaDD+Oio6TKgTZRjGiWZ7vvVXXWu7lX3c5OPcwiMvkw5IrYUcqHfFy6MdpN8fDeTXf5jG2eXpyCntsxNh/RSZIbN8AFvKFqcuiGaCg8tXpuoCAWsRrtcg32Fumc3dnezVLO96M1PVZEDrx573oSQl55GxOAaFfRdMk9IgGdlQUkC6/EBcj74P/kpNOTtDxIoNmJ88gMxmzPdOk/vC12vVTjzm6l+h7bUQOAkRhYvVOTYyeKFWdwk9DhwCmOIG9YTquggAcltEJZ4tWPRLUYkhzmVmBmfDILF3MpxPrwyzqOAXSmkfNBkf0T9NYjX667BK2P02d0qPtID9DdjYXWILy+2qoYZbAv3X0l9G4ZoT4RDOeoFKO/PYxBDWvwLq5Sn06XB4ofBrMVJFaQ54vC9avLDq4fZoYxBRSQwRNcbxfDWhEu+Yum9Y1xWrxNwZ6ttUY6vdpx5BAPmlE20tyx/05FJV7MRMy/Jl9WC4uBw0EjCq/KCabbzBfraHzNTAu7uY2Mqr8sQmuMmpCd6PQleE0fz/1kuLlA1Oi7md2179sn0XVTAUifDKQdib1j7Q9oX0iBmXE4SDDwsvWI4IBlTrSdLVPFkJiEoiF+2JXkeddCTW68VIdDP7vsPEgNQCN1iC0gc5YEgEnc+sAE+GSZUfrBU+TbWkee0V7thSDnacnAePQRlpYbnOvUYIrmERtZWIduH3gLsgPX00kwAAULebV6hYOWWkP1j/DBlfRxajGxllfRW0e15eOLfnO769CW15qOH1oCs7a2Ygc7troOu61s5XuT7N39gER7ZJQZRqZTZA4Rj8I0a3DHH6sms87FlX0mPgfQVr/X9qGb5mIOtkpNE2G4x0qnlhGl/fxGCYufJfKI8obR1cdTr+0pO4sW0LpRt2if+XKvUqbyg97YTAF81v269YSvV2zCZgNuoRUkFYGQ1hd/Q8f6P2XliwKUia3Tx0Ax1x2PZge4AAA", "wallet": "data:image/webp;base64,UklGRnYFAABXRUJQVlA4IGoFAABQLQCdASq0ALQAPm00lUckIyShKBca4JANiWcDwz3y4DnN8p/T0K3wbMEI/TzdozZSaGI1GAmatJOvfOWc3/hVlRPS6vVQM1VsVKEHwjsH3wf6dR3YkbRwlIi+P7RlhX9B4N2UhwKFukqoK31NsWLrWSkbpNGdFRp3i6OcUZPxFBu7mpT6hYYQ39xkmF/pSuJDXLLBsDsvasZgQ01UtGpLnFjcizDen3hIgcY2MrSiA3HpaR2a7PBUYE5zvM3t59e9pLbsJpqm7T7x7WWwshuYw1RKc3MuZ5/yV/Oo9VGTwrnHORgNOl+rWoHxcjy5+ipzZfJMPJ5xnKinXdXrEYZc46tZBZk2lFbxupCOtlKcKf/kqgHx6hvnwL97dD3Zkq+bSWrBaS9qI0b1vhhf5g8DMGuabVaueHwHqM5+OE7M+lFYb8tvNgB71QlWo5fg28VwqYGtNdjohpHpRJ30s7bg2pDUV0sRJacPAb1zV0KLufG8cAD+/G/caimoj7WLksvmXmYlRcczFlO4qVuBvS+X4sJn17MFvv/FRMr07C07WRHcphtMlOeeAT4dm1Te5B7EWLEmCr0Eweh0oDqUgcbF2rHA3m2PqN9lqvbpjr8Thhrzev5DA5n4lXzgHK/7xTd8oW62mV/jO5WYasLesh7lo9uDfVmKNkkHrwSTBo6qS3NqNj1/ouR4y27eRjF663Yuf6/FWoVbQBD4tCeSE6KfoVJtw1h/6qFeNbrbUoqW1AFqeBrlMzjCOr2eAKmGvQt2AAA7h4Sqkovbg167xQbD2T/WU59GWVSjVj4R7kHUiWUqmhqKdmHNDRG8vu/gVZsNC9TaIf67DwIKRSYgb8iTq79o9/nGpJmRBAJzT3XfxY206NCny5Vn4+qThEnByf5AOFot/7C0bpUz04XiXpJqHrBXDXJCQTVSz5U7HYiZmpRGFtzzFI/j3DoExa2w+N8C7lZExWddoiSugAfkp6Bmk3rg6NpPILrNIwNO+92fNWw8gtq0U+cWzLfpypnkbfgPVZN2i94Iq64xCvplTo8CW+hSSLsDMWKfG+/44mL2Muj3K5OCTXewITPaNc/VOFMZRhBKztmsMtfMvUNEKB9PgiN/du2NZI13kz3dsvBQi2uEzn6RXEo+rflRAqkrDHmK2nXmhHGVzEroht8EcTaRb+TVOdiCVG9kz7BiEo8Jhotb1bsilw2eJ9sdbzzA1JeqexrSgSuuHo9y70R+eOsfwk/tv3KTJbZeOrwVPazKxGznyXg51Y/ri/NwJY9ROnXOuXiwZfPxAWo1cuWB0iOqRR4qVujnaUZsW2fCz5+BvTph3DtPZB9Y8SaVjWxepQDg83neSA5/xweLqKlHMEx79NlEtyT2KfZZE+tIMKeDsX+160H7Xc0LM5bQ7Esl+GEG7wNZzh6B+BYsP0wOxw0RB1IB7lm+S1DPw6M+X8Tgz+d7NIpiSenP70M+AKA2XOIhOqQ9YZhhEhin3x24pWzqQSi+w80TH+ZFLS/sekZGNSj8b1WxRjNZVLNvj8sEd3UN0+UNunD0/KksMbpaES41jRD6LErrkGtAz8iEqLMLXUzOH6lBHkzbbASs5Vn91DCteFaz9sSbeDiApaa91iwSN4hTMOPlHpotEGU9LSLFUGev1BgaZa+yhBV+2u6PWJcTz3I+oqF+YwCpoFfARJXa0Mmq7Ywd9SoIf3gI4ga1ASzhH8Jc/Vxxqvw+/2WAQnKA1+cjou+Hw/MzN8/DRwY8n+1pAUpbRIgqyqJ5+UVhhYC47P+Kvp27uZCW6p0pcLwtlxdc6qYrNO54WDtzdBpz0Ric2C1UJEVv0bfCEEJu9GDYTKoAxhRcAAA="};
  /* v132-merchant-clay-art:end */
  if (window.WassalniLang) window.WassalniLang.init();
  T.installBackGuard(() => {
    const active = document.querySelector('[data-mtab].on');
    if (active && active.dataset.mtab !== 'dashboard') goTab('dashboard');
  });
  function goTab(tab) {
    const btn = document.querySelector(`[data-mtab="${tab}"]`);
    if (btn) btn.click();
  }

  async function login(ev) {
    ev.preventDefault();
    const err = $('merchantLoginError');
    err.classList.remove('on');
    const btn = $('btnMerchantLogin');
    btn.disabled = true;
    const btnLabel = btn.textContent;
    btn.textContent = 'جارٍ تسجيل الدخول…';
    try {
      const phone = $('merchantPhone').value.trim()
        .replace(/[٠-٩]/g, (d) => '٠١٢٣٤٥٦٧٨٩'.indexOf(d))
        .replace(/[\s-]/g, '');
      const data = await api('/api/auth/login', {
        method: 'POST',
        body: { role: 'merchant', phone, password: $('merchantPassword').value },
      });
      S.token = data.token;
      session.set('merchant', { token: S.token, sessionExpiresAt: data.sessionExpiresAt || null });
      await enterApp();
    } catch (e) {
      err.textContent = e.message;
      err.classList.add('on');
      toast(e.message);
      err.scrollIntoView({ block: 'center', behavior: 'smooth' });
    } finally { btn.disabled = false; btn.textContent = btnLabel; }
  }
  function logout(callServer = true) {
    if (callServer && S.token) api('/api/auth/logout', { method: 'POST', token: S.token }).catch(() => {});
    session.clear('merchant');
    S.token = null; S.merchant = null; S.orders = []; S.sources = [];
    if (S.socket) { S.socket.disconnect(); S.socket = null; }
    $('merchantAppView').classList.add('hidden');
    $('merchantLoginView').classList.remove('hidden');
  }
  async function enterApp() {
    $('merchantLoginView').classList.add('hidden');
    $('merchantAppView').classList.remove('hidden');
    connectSocket();
    await loadAll();
  }
  async function loadAll() {
    try {
      const me = await T.verifyWithRetry('/api/merchant/me', S.token);
      if (me.token) { // استُعيدت من الكوكي
        S.token = me.token;
        session.set('merchant', { token: S.token, sessionExpiresAt: me.sessionExpiresAt || null });
      }
      const orders = await api('/api/merchant/orders', { token: S.token });
      S.merchant = me.merchant;
      S.sources = me.sources || [];
      S.orders = orders.orders || [];
      S.sales = orders.sales || (me.merchant && me.merchant.sales);
      renderAll();
    } catch (e) {
      if (e.status === 401 || e.status === 403) { toast(e.message); logout(false); }
      else toast('تعذّر الاتصال الآن — جلستك محفوظة، أعد المحاولة بعد لحظات');
    } finally { T.hideBootSplash(); }
  }
  function connectSocket() {
    if (S.socket) { if (!S.socket.connected) S.socket.connect(); return; }
    S.socket = io();
    S.socket.on('connect', () => {
      S.socket.emit('register', { token: S.token });
      const live = $('merchantLive'); live.className = 'live-dot is-online'; live.innerHTML = '<i></i>متصل — الطلبات لحظية';
    });
    S.socket.on('disconnect', () => { const live = $('merchantLive'); live.className = 'live-dot is-offline'; live.innerHTML = '<i></i>انقطع الاتصال — إعادة محاولة'; });
    S.socket.on('order:new', (payload) => {
      const o = payload && payload.order;
      if (o && !S.seenPending.has(o.id)) {
        S.seenPending.add(o.id);
        merchantRing.start();
        showAlert(`طلب جديد بانتظار موافقتك من ${o.passengerName || 'زبون'} — المجموع ${fmt(o.total)}`);
      }
      loadAll();
    });
    let t = null;
    S.socket.on('order:update', () => { clearTimeout(t); t = setTimeout(loadAll, 400); });
    S.socket.on('merchant:account', () => loadAll());
    S.socket.on('notification:new', () => window.dispatchEvent(new Event('wassalni:notification')));
    T.onBanned(S.socket, logout);
  }
  function showAlert(msg) {
    const el = $('merchantAlert');
    el.innerHTML = `${icon('alert')}<span><b>طلب جديد!</b> ${esc(msg)}</span>
      <button class="ring-mute-btn" type="button" data-ring-mute>${icon('volume')}<span>كتم النغمة مؤقتاً</span></button>`;
    const muteBtn = el.querySelector('[data-ring-mute]');
    if (muteBtn) muteBtn.addEventListener('click', () => {
      const muted = merchantRing.toggleMute();
      muteBtn.querySelector('span:last-child').textContent = muted ? 'تشغيل النغمة' : 'كتم النغمة مؤقتاً';
    });
    el.classList.remove('hidden');
    clearTimeout(el._h);
    el._h = setTimeout(() => { if (!S.orders.some((o) => o.status === 'pending_merchant')) el.classList.add('hidden'); }, 12000);
  }

  function dayStart(offset = 0) {
    const d = new Date(); d.setHours(0, 0, 0, 0);
    return d.getTime() - offset * 86400000;
  }
  const orderAt = (o) => o.deliveredAt || o.updatedAt || o.createdAt || 0;
  function deliveredOrders() { return S.orders.filter((o) => o.status === 'delivered'); }
  function salesOnDay(offset) {
    const from = dayStart(offset); const to = from + 86400000;
    return deliveredOrders().filter((o) => orderAt(o) >= from && orderAt(o) < to)
      .reduce((sum, o) => sum + (o.subtotal || 0), 0);
  }
  function greeting() {
    const h = new Date().getHours();
    if (h < 5) return 'ليلة سعيدة،';
    if (h < 12) return 'صباح الخير،';
    if (h < 17) return 'نهارك سعيد،';
    return 'مساء الخير،';
  }

  function renderAll() {
    if (!S.merchant) return;
    const name = S.merchant.name || 'حساب المتجر';
    $('merchantName').textContent = name;
    $('merchantHello').textContent = greeting();
    if (!$('merchantAvatar').querySelector('img')) $('merchantAvatar').innerHTML = `<img src="${MERCHANT_CLAY_ART.store}" alt="" aria-hidden="true">`;
    $('merchantSourcesLine').textContent = (S.merchant.sources || [])
      .map((x) => x.name + (x.approvalStatus === 'pending' ? ' (بانتظار الموافقة)' : '')).join(' • ')
      || 'أنشئ متجرك أو مطعمك من تبويب «متجري»';
    const openCount = S.sources.filter((x) => x.isOpen !== false).length;
    const openToggle = $('btnMerchantOpenToggle');
    if (openToggle) {
      const allOpen = S.sources.length > 0 && openCount === S.sources.length;
      openToggle.classList.toggle('is-open', allOpen);
      openToggle.classList.toggle('is-partial', openCount > 0 && !allOpen);
      openToggle.setAttribute('aria-checked', String(allOpen));
      openToggle.querySelector('.merchant-open-label').textContent = !S.sources.length
        ? 'لا متجر بعد' : allOpen ? 'المتجر مفتوح' : openCount ? 'بعض المتاجر مفتوحة' : 'المتجر مغلق';
    }
    $('merchantOpenChip').textContent = S.sources.length
      ? (openCount ? `${fmtNum(openCount)} / ${fmtNum(S.sources.length)} مفتوح لاستقبال الطلبات` : 'كل متاجرك مغلقة الآن')
      : '';
    const pending = S.orders.filter((o) => o.status === 'pending_merchant').length;
    if (!pending) merchantRing.stop();
    const pc = $('pendingCount');
    pc.textContent = fmtNum(pending);
    pc.classList.toggle('hidden', !pending);
    renderDashboard();
    renderOrders();
    renderSources();
    renderAccount();
  }

  /* v132: داخل «وصلني متجر» مطابق لصورة نموذج «هادئة 1» المعتمد
     عنصراً عنصراً وبترتيبه: ترويسة، أرباح اليوم برسم، حالة الطلبات
     بثلاث بطاقات طينية، طلب جديد أو حالة هادئة، قائمة طينية، ثم
     بقية معلومات اللوحة الحقيقية تحتها بلا حذف أي وظيفة. */
  const clayImg = (key, cls) => `<img class="${cls}" src="${MERCHANT_CLAY_ART[key]}" alt="" aria-hidden="true">`;
  function countdownText(deadline) {
    if (!deadline) return '--:--';
    const left = Math.max(0, Math.floor((deadline - Date.now()) / 1000));
    return `${String(Math.floor(left / 60)).padStart(2, '0')}:${String(left % 60).padStart(2, '0')}`;
  }
  function ageText(at) {
    const mins = Math.max(0, Math.floor((Date.now() - (at || Date.now())) / 60000));
    if (mins < 1) return 'الآن';
    if (mins === 1) return 'قبل دقيقة';
    if (mins === 2) return 'قبل دقيقتين';
    if (mins < 60) return `قبل ${fmtNum(mins)} دقيقة`;
    return fmtDateTime(at);
  }
  setInterval(() => {
    document.querySelectorAll('[data-order-countdown]').forEach((el) => {
      el.textContent = countdownText(Number(el.dataset.orderCountdown));
    });
  }, 1000);

  function renderDashboard() {
    const wrap = $('merchantDashboard');
    if (!wrap) return;
    const sales = S.sales || {};
    const pending = S.orders.filter((o) => o.status === 'pending_merchant')
      .sort((a, b) => (a.approvalDeadline || a.createdAt || 0) - (b.approvalDeadline || b.createdAt || 0));
    const preparing = S.orders.filter((o) => ['accepted', 'preparing'].includes(o.status));
    const ready = S.orders.filter((o) => ['ready', 'assigned', 'at_source'].includes(o.status));
    const withDriver = S.orders.filter((o) => ['ready', 'assigned', 'at_source', 'picked_up', 'on_the_way', 'at_customer'].includes(o.status));
    const deliveredToday = deliveredOrders().filter((o) => orderAt(o) >= dayStart(0));
    const todaySales = sales.salesToday || 0;
    const yesterdaySales = salesOnDay(1);
    const avgOrder = deliveredToday.length ? Math.round(todaySales / deliveredToday.length) : 0;
    let deltaHtml = '';
    if (yesterdaySales > 0) {
      const pct = Math.round(((todaySales - yesterdaySales) / yesterdaySales) * 100);
      deltaHtml = `<span class="m-delta ${pct >= 0 ? 'up' : 'down'}">${pct >= 0 ? '▲' : '▼'} ${fmtNum(Math.abs(pct))}%</span>`;
    } else if (todaySales > 0) {
      deltaHtml = '<span class="m-delta up">أول مبيعاتك اليوم</span>';
    }
    const en = (() => { try { return localStorage.getItem('wassalni-lang') === 'en'; } catch { return false; } })();
    const days = [6, 5, 4, 3, 2, 1, 0].map((off) => ({
      off, value: off === 0 ? todaySales : salesOnDay(off),
      label: new Date(dayStart(off)).toLocaleDateString(en ? 'en-GB' : 'ar-IQ-u-nu-latn', { weekday: 'short' }).slice(0, en ? 3 : 9),
    }));
    const maxDay = Math.max(...days.map((d) => d.value), 1);
    const hasSales = days.some((d) => d.value > 0);
    const pts = days.map((d, i) => {
      const x = en ? 14 + i * 48.7 : 306 - i * 48.7;
      const y = hasSales ? 78 - (d.value / maxDay) * 58 : 66;
      return { ...d, x: Math.round(x * 10) / 10, y: Math.round(y * 10) / 10 };
    });
    const line = pts.map((p, i) => `${i ? 'L' : 'M'}${p.x},${p.y}`).join(' ');
    const area = `${line} L${pts[pts.length - 1].x},88 L${pts[0].x},88 Z`;
    const chartHtml = `
      <div class="m-earnings-chart${hasSales ? '' : ' is-empty'}" role="img"
        aria-label="رسم مبيعات آخر 7 أيام">
        <svg viewBox="0 0 320 92" preserveAspectRatio="none" aria-hidden="true">
          <defs><linearGradient id="mEarnFill" x1="0" y1="0" x2="0" y2="1">
            <stop offset="0" stop-color="#c9b8ef" stop-opacity=".75"/>
            <stop offset="1" stop-color="#e7def9" stop-opacity=".12"/>
          </linearGradient></defs>
          <path class="m-chart-area" d="${area}" fill="url(#mEarnFill)"></path>
          <path class="m-chart-line" d="${line}"></path>
          ${pts.map((p) => `<circle class="m-chart-dot${p.off === 0 ? ' today' : ''}" cx="${p.x}" cy="${p.y}" r="${p.off === 0 ? 4.5 : 3}"></circle>`).join('')}
        </svg>
        ${hasSales ? '' : '<div class="m-chart-empty">لا مبيعات مسلّمة في آخر 7 أيام بعد</div>'}
        <div class="m-chart-days">${days.map((d) => `<span class="${d.off === 0 ? 'today' : ''}">${esc(d.label)}</span>`).join('')}</div>
      </div>`;
    const attn = [];
    if (pending.length > 1) attn.push(['bag', `${fmtNum(pending.length)} طلب بانتظار موافقتك`, 'وافق أو ارفض قبل انتهاء المهلة', 'orders', 'pending']);
    S.sources.forEach((src) => {
      if (src.approvalStatus === 'pending') attn.push(['clock', `${src.name} بانتظار موافقة الإدارة`, 'جهّز قائمتك وصورك أثناء الانتظار', 'menu', null]);
      if (src.approvalStatus === 'rejected') attn.push(['alert', `${src.name} مرفوض من الإدارة`, src.approvalRejectReason || 'عدّل البيانات ليُعاد للمراجعة', 'menu', null]);
      if (src.isOpen === false && src.approvalStatus !== 'pending') attn.push(['power', `${src.name} مغلق الآن`, 'لن تصلك طلبات جديدة حتى تفتحه', 'menu', null]);
      const items = (src.type === 'restaurant' ? src.menu : src.products) || [];
      items.filter((i) => i.stock != null && i.stock <= 3 && i.available !== false).slice(0, 3)
        .forEach((i) => attn.push(['box', `مخزون منخفض: ${i.name}`, `بقي ${fmtNum(i.stock)} في ${src.name}`, 'menu', null]));
    });
    const itemAgg = new Map();
    deliveredOrders().forEach((o) => (o.items || []).forEach((i) => {
      const cur = itemAgg.get(i.name) || { name: i.name, qty: 0, revenue: 0 };
      cur.qty += i.qty || 1;
      cur.revenue += (i.price || 0) * (i.qty || 1);
      itemAgg.set(i.name, cur);
    }));
    const topItems = [...itemAgg.values()].sort((a, b) => b.qty - a.qty).slice(0, 5);
    const recent = S.orders.slice(0, 5);
    const allItems = S.sources.flatMap((src) => (src.type === 'restaurant' ? src.menu : src.products) || []);
    const activeCount = pending.length + preparing.length + withDriver.length;
    const outstanding = S.report && S.report.statement ? S.report.statement.outstanding : null;
    if (!S.report && !S.reportLoading && S.token) loadReport();
    const newOrder = pending[0] || null;
    const newOrderHtml = newOrder ? `
      <section class="m-new-order" aria-label="طلب جديد">
        <div class="m-new-order-top">
          <span class="m-new-badge">${icon('bell')} طلب جديد</span>
          <span class="m-new-id num">#${esc(String(newOrder.id || '').slice(-6))}</span>
          <span class="m-new-age">${esc(ageText(newOrder.createdAt))} • ${fmtNum((newOrder.items || []).reduce((n, i) => n + (i.qty || 1), 0))} أصناف</span>
          <span class="m-new-timer"><span class="m-timer-ic">${icon('clock')}</span>
            <b class="num" data-order-countdown="${esc(newOrder.approvalDeadline || '')}">${countdownText(newOrder.approvalDeadline)}</b>
            <small>متبقي للقبول</small></span>
        </div>
        <div class="m-new-order-body">
          <div class="m-new-items">
            ${(newOrder.items || []).slice(0, 3).map((i) => `<b>${esc(i.name)} <span class="num">×${fmtNum(i.qty || 1)}</span></b>`).join('')}
            ${(newOrder.items || []).length > 3 ? `<span>+${fmtNum(newOrder.items.length - 3)} أصناف أخرى</span>` : ''}
            <span>${esc(newOrder.sourceName || '')} • ${esc(newOrder.passengerName || 'زبون')}</span>
          </div>
          <div class="m-new-total"><span>الإجمالي</span><b class="num">${fmt(newOrder.total)}</b></div>
          <div class="m-new-address">${icon('pin')}<span>${esc(newOrder.deliveryAddress || 'العنوان عند قبول الطلب')}</span></div>
        </div>
        <div class="m-new-actions">
          <button type="button" class="m-accept-btn" data-dash-accept="${esc(newOrder.id)}">${icon('check')} قبول الطلب</button>
          <button type="button" class="m-reject-btn" data-dash-reject="${esc(newOrder.id)}">${icon('x')} رفض</button>
        </div>
      </section>` : `
      <section class="m-new-order is-empty" aria-label="لا طلبات جديدة">
        ${clayImg('orders', 'm-empty-clay')}
        <div><b>لا طلبات جديدة الآن</b>
        <span>${S.sources.some((x) => x.isOpen !== false)
          ? 'متجرك يستقبل الطلبات، وكل طلب جديد سيظهر هنا فوراً مع نغمة تنبيه.'
          : 'افتح متجرك من المفتاح بالأعلى حتى تصلك طلبات جديدة هنا.'}</span></div>
      </section>`;
    wrap.innerHTML = `
    <div class="m-dash">
      <section class="m-earnings">
        <div class="m-earnings-head">
          <span class="m-earnings-title">أرباح اليوم ${deltaHtml}</span>
          <button type="button" class="m-report-link" data-dash-go="account">عرض التقرير ${icon('back')}</button>
        </div>
        <div class="m-earnings-val num">${fmt(todaySales)}</div>
        <div class="m-earnings-sub">${icon('calendar')} ${fmtNum(deliveredToday.length)} طلب مكتمل اليوم</div>
        ${chartHtml}
        <div class="m-earnings-meta">
          ${avgOrder ? `<span>متوسط الطلب ${fmt(avgOrder)}</span>` : ''}
          <span>إجمالي المبيعات ${fmt(sales.salesTotal || 0)}</span>
          <span>${fmtNum(sales.ordersDelivered || 0)} طلب مُسلّم إجمالاً</span>
        </div>
      </section>

      <div class="m-section-head"><h3>حالة الطلبات</h3>
        <button type="button" data-dash-go="orders">عرض الكل ${icon('back')}</button></div>
      <div class="m-status-grid">
        <button type="button" class="m-status-card is-preparing" data-dash-go="orders" data-dash-filter="preparing">
          ${clayImg('preparing', 'm-status-clay')}<b class="num">${fmtNum(preparing.length)}</b><span>قيد التحضير</span></button>
        <button type="button" class="m-status-card is-ready" data-dash-go="orders" data-dash-filter="driver">
          ${clayImg('ready', 'm-status-clay')}<b class="num">${fmtNum(ready.length)}</b><span>جاهز</span></button>
        <button type="button" class="m-status-card is-delivered" data-dash-go="orders" data-dash-filter="done">
          ${clayImg('delivered', 'm-status-clay')}<b class="num">${fmtNum(deliveredToday.length)}</b><span>تم التوصيل</span></button>
      </div>

      ${newOrderHtml}

      <nav class="m-clay-menu" aria-label="أقسام المتجر">
        <button type="button" class="m-menu-card is-products" data-dash-go="menu">
          ${clayImg('products', 'm-menu-clay')}<b>المنتجات</b><span>${fmtNum(allItems.length)} منتج</span></button>
        <button type="button" class="m-menu-card is-orders" data-dash-go="orders">
          ${clayImg('orders', 'm-menu-clay')}<b>الطلبات</b><span>${fmtNum(activeCount)} قيد التنفيذ</span></button>
        <button type="button" class="m-menu-card is-reports" data-dash-go="account">
          ${clayImg('reports', 'm-menu-clay')}<b>التقارير</b><span>ملخص الأداء</span></button>
        <button type="button" class="m-menu-card is-wallet" data-dash-go="account" data-dash-wallet="1">
          ${clayImg('wallet', 'm-menu-clay')}<b>المحفظة</b><span>${outstanding == null ? 'التسويات والمستحقات' : `المستحق ${fmt(outstanding)}`}</span></button>
      </nav>
      <div class="m-dash-actions">
        <button type="button" data-dash-add-item>${icon('plus')} إضافة صنف</button>
        <button type="button" data-dash-go="expansions">${icon('ticket')} حجوزات وعروض</button>
      </div>

      ${attn.length ? `<div class="m-panel m-attn">
        <div class="m-panel-head"><h3>${icon('alert')} يحتاج انتباهك</h3></div>
        ${attn.slice(0, 6).map(([ic, title, sub, tab, filter]) => `
          <button type="button" class="m-row" style="width:100%;text-align:start;background:none" data-dash-go="${tab}"${filter ? ` data-dash-filter="${filter}"` : ''}>
            <span class="m-row-ic">${icon(ic)}</span>
            <span class="m-row-main"><b>${esc(title)}</b><span>${esc(sub)}</span></span>
            <span class="m-row-end">${icon('back')}</span>
          </button>`).join('')}
      </div>` : ''}
      <div class="m-panel">
        <div class="m-panel-head"><h3>${icon('star')} الأكثر مبيعاً عندك</h3></div>
        ${topItems.length ? topItems.map((i, idx) => `
          <div class="m-row">
            <span class="m-row-ic">${icon(idx === 0 ? 'star' : 'bag')}</span>
            <span class="m-row-main"><b>${esc(i.name)}</b><span>بيع ${fmtNum(i.qty)} مرة</span></span>
            ${i.revenue ? `<span class="m-row-end num">${fmt(i.revenue)}</span>` : ''}
          </div>`).join('')
          : '<div class="m-empty-note">لا أصناف مباعة بعد — بعد أول طلب مسلّم ستظهر هنا أصنافك الأقوى.</div>'}
      </div>
      <div class="m-panel">
        <div class="m-panel-head"><h3>${icon('history')} أحدث الطلبات</h3>
          <button type="button" class="mini-act" data-dash-go="orders">كل الطلبات</button></div>
        ${recent.length ? recent.map((o) => `
          <button type="button" class="m-row" style="width:100%;text-align:start;background:none" data-dash-go="orders">
            <span class="m-row-ic">${icon('bag')}</span>
            <span class="m-row-main"><b>${esc(o.sourceName || '')} — ${esc(o.passengerName || 'زبون')}</b>
            <span>${T.orderStatusLabel(o.status)} • ${fmtDateTime(o.createdAt)}</span></span>
            <span class="m-row-end num">${fmt(o.total)}</span>
          </button>`).join('')
          : '<div class="m-empty-note">لا طلبات بعد — طلبات زبائنك ستظهر هنا لحظياً مع تنبيه صوتي.</div>'}
      </div>
    </div>`;
    wrap.querySelectorAll('[data-dash-go]').forEach((el) => el.addEventListener('click', () => {
      if (el.dataset.dashFilter) S.orderFilter = el.dataset.dashFilter;
      goTab(el.dataset.dashGo);
      if (el.dataset.dashGo === 'orders') renderOrders();
      if (el.dataset.dashWallet) setTimeout(() => {
        const r = $('merchantReport'); if (r) r.scrollIntoView({ behavior: 'smooth', block: 'start' });
      }, 80);
    }));
    const acceptBtn = wrap.querySelector('[data-dash-accept]');
    if (acceptBtn) acceptBtn.addEventListener('click', () => decide(acceptBtn.dataset.dashAccept, 'accept', acceptBtn));
    const rejectBtn = wrap.querySelector('[data-dash-reject]');
    if (rejectBtn) rejectBtn.addEventListener('click', async () => {
      const reason = await T.promptDialog('سبب رفض الطلب (يصل الزبون):', '');
      if (reason === null) return;
      if (!reason.trim()) { toast('اذكر سبب الرفض'); return; }
      decide(rejectBtn.dataset.dashReject, 'reject', rejectBtn, reason.trim());
    });
    const addBtn = wrap.querySelector('[data-dash-add-item]');
    if (addBtn) addBtn.addEventListener('click', () => {
      const src = S.sources[0];
      if (src) openItemForm(src.type, src, null);
      else { goTab('menu'); toast('أنشئ متجرك أولاً ثم أضف أصنافك'); }
    });
  }

  function orderCard(o, history) {
    const items = o.items || [];
    const actions = [];
    if (o.status === 'pending_merchant') {
      actions.push(`<button class="btn merchant-cta btn-sm" type="button" data-m-accept="${esc(o.id)}">${icon('check')} موافقة على الطلب</button>`);
      actions.push(`<button class="btn btn-danger btn-sm" type="button" data-m-reject="${esc(o.id)}">${icon('x')} رفض</button>`);
    } else if (o.status === 'accepted') {
      actions.push(`<button class="btn merchant-cta btn-sm" type="button" data-m-status="preparing" data-id="${esc(o.id)}">${icon('clock')} بدء التحضير</button>`);
    } else if (o.status === 'preparing') {
      actions.push(`<button class="btn btn-yellow btn-sm" type="button" data-m-status="ready" data-id="${esc(o.id)}">${icon('check')} جاهز للاستلام</button>`);
    }
    return `<div class="merchant-order ${o.status === 'pending_merchant' ? 'is-pending' : ''} st-${esc(o.status)}">
      <div class="m-order-top">
        <span class="m-order-store">${esc(o.sourceName || '')}</span>
        <span class="status-pill st-${esc(o.status)}"><i></i>${T.orderStatusLabel(o.status)}</span>
        <span class="m-order-total num">${fmt(o.total)}</span>
      </div>
      <div class="m-order-time num">${fmtDateTime(o.createdAt)}</div>
      <div class="m-order-items">
        ${items.map((i) => `<span class="m-item-chip"><span class="m-qty num">${fmtNum(i.qty || 1)}×</span>${esc(i.name)}${i.note ? ` <small>(${esc(i.note)})</small>` : ''}</span>`).join('')}
      </div>
      <div class="m-order-meta">
        الزبون: <b>${esc(o.passengerName || '—')}</b>${o.phone ? ` • <a href="tel:${esc(o.phone)}" class="num">${esc(o.phone)}</a>` : ''}<br>
        العنوان: ${esc(o.deliveryAddress || '—')}${o.note ? `<br>ملاحظة: ${esc(o.note)}` : ''}<br>
        ${o.itemsDiscount ? `الأصناف قبل خصوماتك ${fmt(o.subtotalBeforeDiscount)} − خصومات الأصناف ${fmt(o.itemsDiscount)} = ` : ''}الأصناف ${fmt(o.subtotal)} + ${o.priceIncludesDelivery
          ? 'التوصيل مشمول في أسعارك (لا يدفع الزبون رسماً إضافياً)'
          : `توصيل ${fmt(o.deliveryFee)}`} = <b>${fmt(o.total)}</b>
        • الدفع: ${T.paymentLabel(o.payment)}${o.payment === 'cash' ? ' عند الاستلام' : ''}
        ${o.driverName ? `<br>سائق الدلفري: <b>${esc(o.driverName)}</b>` : ''}
        ${o.cancelReason ? `<br><span class="muted">${esc(o.cancelReason)}</span>` : ''}
      </div>
      ${o.status === 'pending_merchant' && o.approvalDeadline
        ? `<span class="m-deadline">${icon('clock')} وافق قبل ${esc(new Date(o.approvalDeadline).toLocaleTimeString('ar-IQ-u-nu-latn', { hour: 'numeric', minute: '2-digit' }))} وإلا أُلغي الطلب تلقائياً</span>` : ''}
      ${actions.length && !history ? `<div class="merchant-order-actions">${actions.join('')}</div>` : ''}
    </div>`;
  }
  const ORDER_FILTERS = [
    ['all', 'الكل', () => true],
    ['pending', 'بانتظار الموافقة', (o) => o.status === 'pending_merchant'],
    ['preparing', 'قيد التحضير', (o) => ['accepted', 'preparing'].includes(o.status)],
    ['driver', 'جاهز / مع الدلفري', (o) => ['ready', 'assigned', 'at_source', 'picked_up', 'on_the_way', 'at_customer'].includes(o.status)],
    ['done', 'منتهية', (o) => !T.ORDER_ACTIVE.includes(o.status)],
  ];
  function renderOrders() {
    const filtersEl = $('merchantOrderFilters');
    if (filtersEl) {
      filtersEl.innerHTML = ORDER_FILTERS.map(([key, label, fn]) => `
        <button type="button" role="tab" data-m-filter="${key}" class="${S.orderFilter === key ? 'on' : ''}">
          ${label}<span class="m-f-count num">${fmtNum(S.orders.filter(fn).length)}</span>
        </button>`).join('');
      filtersEl.querySelectorAll('[data-m-filter]').forEach((el) => el.addEventListener('click', () => {
        S.orderFilter = el.dataset.mFilter;
        renderOrders();
      }));
    }
    const activeFn = (ORDER_FILTERS.find(([k]) => k === S.orderFilter) || ORDER_FILTERS[0])[2];
    const list = S.orders.filter(activeFn);
    const isDone = S.orderFilter === 'done';
    $('merchantOrders').innerHTML = list.slice(0, isDone ? 30 : 100).map((o) => orderCard(o, isDone)).join('');
    const emptyTexts = {
      all: ['bag', 'لا طلبات بعد', 'طلبات زبائن مطعمك/متجرك ستظهر هنا لحظياً مع تنبيه صوتي لتوافق عليها.'],
      pending: ['check', 'لا طلبات بانتظار موافقتك', 'كل طلب جديد سيظهر هنا فوراً مع نغمة تنبيه.'],
      preparing: ['clock', 'لا طلبات قيد التحضير', 'بعد موافقتك على طلب وبدء تحضيره سيظهر هنا.'],
      driver: ['bike', 'لا طلبات جاهزة أو مع الدلفري', 'عندما تعلّم طلباً جاهزاً سيُعرض على سائقي الدلفري ويظهر هنا.'],
      done: ['history', 'لا طلبات منتهية بعد', 'الطلبات المُسلّمة والملغاة ستظهر هنا.'],
    };
    const [eIcon, eTitle, eSub] = emptyTexts[S.orderFilter] || emptyTexts.all;
    $('merchantOrdersEmpty').innerHTML = list.length ? '' : T.emptyState(eIcon, eTitle, eSub);
    $('merchantOrders').querySelectorAll('[data-m-accept]').forEach((el) =>
      el.addEventListener('click', () => decide(el.dataset.mAccept, 'accept', el)));
    $('merchantOrders').querySelectorAll('[data-m-reject]').forEach((el) =>
      el.addEventListener('click', async () => {
        const reason = await T.promptDialog('سبب رفض الطلب (يصل الزبون):', '');
        if (reason === null) return;
        if (!reason.trim()) { toast('اذكر سبب الرفض'); return; }
        decide(el.dataset.mReject, 'reject', el, reason.trim());
      }));
    $('merchantOrders').querySelectorAll('[data-m-status]').forEach((el) =>
      el.addEventListener('click', async () => {
        el.disabled = true;
        try {
          await api(`/api/merchant/orders/${encodeURIComponent(el.dataset.id)}/status`,
            { method: 'POST', body: { status: el.dataset.mStatus }, token: S.token });
          toast(el.dataset.mStatus === 'ready' ? 'الطلب جاهز — يُعرض الآن على سائقي الدلفري' : 'بدأ تحضير الطلب');
          loadAll();
        } catch (e) { toast(e.message); el.disabled = false; }
      }));
  }
  async function decide(orderId, decision, btn, reason) {
    btn.disabled = true;
    try {
      await api(`/api/merchant/orders/${encodeURIComponent(orderId)}/${decision}`,
        { method: 'POST', body: reason ? { reason } : {}, token: S.token });
      toast(decision === 'accept' ? 'وافقت على الطلب — ابدأ التحضير' : 'رفضت الطلب وأُبلغ الزبون');
      loadAll();
    } catch (e) { toast(e.message); btn.disabled = false; }
  }

  function approvalBadge(src) {
    if (src.approvalStatus === 'pending') {
      return '<span class="approval-badge">بانتظار موافقة الإدارة — جهّز قائمتك وصورك الآن</span>';
    }
    if (src.approvalStatus === 'rejected') {
      return `<span class="approval-badge rejected">مرفوض من الإدارة${src.approvalRejectReason ? ': ' + esc(src.approvalRejectReason) : ''} — عدّل البيانات ليُعاد للمراجعة</span>`;
    }
    if (src.active === false) return '<span class="approval-badge rejected">معتمد لكنه غير مفعّل من الإدارة — منتجاتك لن تظهر للزبون حتى تفعّله الإدارة</span>';
    return '<span class="approval-badge ok">معتمد ويظهر للزبائن — منتجاتك المتوفرة تظهر فوراً</span>';
  }
  function renderSources() {
    const wrap = $('merchantSources');
    const createCard = `<div class="card merchant-card">
      <div class="entity-head"><h3>${icon('store')} متاجري ومطاعمي</h3>
        <button class="btn btn-yellow btn-sm" type="button" id="btnMerchantCreateSource">${icon('plus')} + إنشاء متجر / مطعم</button>
      </div>
      <p class="small muted" style="line-height:1.8">أنشئ متجرك بنفسك: الاسم والنوع والعنوان والموقع والصورة وساعات العمل وصفحة إنستغرام.
      يُربط بحسابك فوراً، ويظهر للزبائن بعد موافقة الإدارة — وبانتظارها جهّز قائمتك وأسعارك وصورك.</p>
    </div>`;
    if (!S.sources.length) {
      wrap.innerHTML = createCard + `<div class="card merchant-card">${T.emptyState('store', 'لا متجر في حسابك بعد',
        'اضغط «+ إنشاء متجر / مطعم» وأضف بياناته، ثم أضف أطباقك أو منتجاتك بصورها من الاستوديو.')}</div>`;
      $('btnMerchantCreateSource').addEventListener('click', () => openSourceForm(null));
      return;
    }
    const allItems = S.sources.flatMap((src) => (src.type === 'restaurant' ? src.menu : src.products) || []);
    const summaryHtml = `<div class="m-kpis" style="margin-bottom:13px">
      <div class="m-kpi"><span class="m-kpi-ic">${icon('store')}</span><b class="num">${fmtNum(S.sources.length)}</b><span>متاجري ومطاعمي</span></div>
      <div class="m-kpi"><span class="m-kpi-ic">${icon('list')}</span><b class="num">${fmtNum(allItems.length)}</b><span>كل الأصناف</span></div>
      <div class="m-kpi"><span class="m-kpi-ic">${icon('check')}</span><b class="num">${fmtNum(allItems.filter((i) => i.available !== false).length)}</b><span>متوفر للطلب</span></div>
      <div class="m-kpi"><span class="m-kpi-ic">${icon('ticket')}</span><b class="num">${fmtNum(allItems.filter((i) => i.discountType && i.discountValue).length)}</b><span>عليه خصم</span></div>
    </div>`;
    wrap.innerHTML = summaryHtml + createCard + S.sources.map((src) => {
      const isRest = src.type === 'restaurant';
      const items = (isRest ? src.menu : src.products) || [];
      return `<div class="card merchant-card">
        <div class="entity-head">
          <h3>${T.thumbHtml(src.imageUrl, isRest ? 'food' : 'store', 'thumb-sm')} ${esc(src.name || '')}</h3>
          <span class="open-badge ${src.isOpen !== false ? '' : 'closed'}"><i></i>${src.isOpen !== false ? 'مفتوح الآن' : 'مغلق الآن'}</span>
        </div>
        <div style="display:flex;gap:8px;flex-wrap:wrap;align-items:center;margin-bottom:10px">
          ${approvalBadge(src)}
          ${src.priceIncludesDelivery ? '<span class="incl-badge">أسعارك تشمل التوصيل</span>' : '<span class="incl-badge">التوصيل يُضاف عند الطلب</span>'}
          ${src.instagram ? `<a class="ig-btn" href="${esc(src.instagramUrl || ('https://www.instagram.com/' + src.instagram + '/'))}" target="_blank" rel="noopener">${icon('instagram')}@${esc(src.instagram)}</a>` : ''}
        </div>
        <div style="display:flex;gap:9px;flex-wrap:wrap;margin-bottom:12px">
          <button class="btn ${src.isOpen !== false ? 'btn-danger' : 'btn-primary'} btn-sm" type="button"
            data-m-open="${esc(src.type)}:${esc(src.id)}" data-open="${src.isOpen !== false ? '0' : '1'}">
            ${icon('power')} ${src.isOpen !== false ? 'إغلاق استقبال الطلبات' : 'فتح استقبال الطلبات'}</button>
          <button class="btn btn-yellow btn-sm" type="button" data-m-add-item="${esc(src.type)}:${esc(src.id)}">
            ${icon('plus')} + إضافة ${isRest ? 'طبق' : 'منتج'}</button>
          <button class="btn btn-outline btn-sm" type="button" data-m-edit-source="${esc(src.type)}:${esc(src.id)}">
            ${icon('edit')} تعديل بيانات المتجر</button>
        </div>
        <div>${items.map((i) => `
          <div class="list-row merchant-item-row" style="cursor:default">
            ${T.thumbHtml(i.imageUrl, isRest ? 'food' : 'box', 'thumb-sm')}
            <span class="row-main merchant-item-main">
              <span class="row-title">${typeof i.stock === 'number' ? fmtNum(i.stock) + ' ' : ''}${esc(i.name || '')}</span>
              ${[i.category, i.description, i.unit].filter(Boolean).length
                ? `<span class="row-sub">${esc([i.category, i.description, i.unit].filter(Boolean).join(' • '))}</span>` : ''}
              <span class="merchant-item-price">${T.itemPriceHtml(i)}${typeof i.stock === 'number' ? ` <span class="small muted">• الكمية: ${fmtNum(i.stock)}${i.stock <= 0 ? ' (نفدت)' : ''}</span>` : ''}${src.priceIncludesDelivery ? ' <span class="small muted">شامل التوصيل</span>' : ''}</span>
              <span class="merchant-item-avail">
                <button class="avail-switch ${i.available !== false ? 'on' : ''}" type="button"
                  data-m-avail="${esc(src.type)}:${esc(src.id)}:${esc(i.id)}" data-avail="${i.available !== false ? '0' : '1'}"
                  aria-pressed="${i.available !== false}" title="زر التوفر: فعّله ليُطلب الصنف أو أطفئه">
                  <span class="as-track"><span class="as-knob"></span></span>${i.available !== false ? 'متوفر' : 'غير متوفر'}
                </button>
              </span>
            </span>
            <span class="row-actions merchant-item-actions">
              <button class="mini-act" type="button" data-m-edit-item="${esc(src.type)}:${esc(src.id)}:${esc(i.id)}">${icon('edit')}تعديل والصورة</button>
              <button class="mini-act danger" type="button" data-m-del-item="${esc(src.type)}:${esc(src.id)}:${esc(i.id)}">${icon('trash')}حذف</button>
            </span>
          </div>`).join('') || T.emptyState(isRest ? 'food' : 'box', 'القائمة فارغة', 'أضف أول صنف بصورته من الاستوديو وسعره.')}
        </div>
      </div>`;
    }).join('');
    wrap.querySelectorAll('[data-m-open]').forEach((el) => el.addEventListener('click', async () => {
      const [type, id] = el.dataset.mOpen.split(':');
      el.disabled = true;
      try {
        await api(`/api/merchant/sources/${type}/${encodeURIComponent(id)}/open`,
          { method: 'PUT', body: { isOpen: el.dataset.open === '1' }, token: S.token });
        toast(el.dataset.open === '1' ? 'فُتح استقبال الطلبات' : 'أُغلق استقبال الطلبات');
        loadAll();
      } catch (e) { toast(e.message); el.disabled = false; }
    }));
    const createBtn = $('btnMerchantCreateSource');
    if (createBtn) createBtn.addEventListener('click', () => openSourceForm(null));
    wrap.querySelectorAll('[data-m-edit-source]').forEach((el) => el.addEventListener('click', () => {
      const [type, id] = el.dataset.mEditSource.split(':');
      openSourceForm(S.sources.find((x) => x.id === id && x.type === type));
    }));
    wrap.querySelectorAll('[data-m-avail]').forEach((el) => el.addEventListener('click', async () => {
      const [type, id, itemId] = el.dataset.mAvail.split(':');
      const available = el.dataset.avail === '1';
      el.disabled = true;
      try {
        const data = await api(`/api/merchant/sources/${type}/${encodeURIComponent(id)}/items/${encodeURIComponent(itemId)}/available`,
          { method: 'PUT', body: { available }, token: S.token });
        toast(data.message || (available ? 'فُعّل الصنف — صار متوفراً ويمكن للزبون طلبه' : 'أُطفئ الصنف — يظهر للزبون غير متوفر ولا يُطلب'), 7000);
        loadAll();
      } catch (e) { toast(e.message); el.disabled = false; }
    }));
    wrap.querySelectorAll('[data-m-add-item]').forEach((el) => el.addEventListener('click', () => {
      const [type, id] = el.dataset.mAddItem.split(':');
      openItemForm(type, S.sources.find((x) => x.id === id), null);
    }));
    wrap.querySelectorAll('[data-m-edit-item]').forEach((el) => el.addEventListener('click', () => {
      const [type, id, itemId] = el.dataset.mEditItem.split(':');
      const src = S.sources.find((x) => x.id === id);
      const items = (type === 'restaurant' ? src.menu : src.products) || [];
      openItemForm(type, src, items.find((x) => x.id === itemId));
    }));
    wrap.querySelectorAll('[data-m-del-item]').forEach((el) => el.addEventListener('click', async () => {
      const [type, id, itemId] = el.dataset.mDelItem.split(':');
      if (!await T.confirmDialog('حذف هذا الصنف من قائمتك؟')) return;
      try {
        await api(`/api/merchant/sources/${type}/${encodeURIComponent(id)}/items/${encodeURIComponent(itemId)}`,
          { method: 'DELETE', token: S.token });
        toast('حُذف الصنف');
        loadAll();
      } catch (e) { toast(e.message); }
    }));
  }

  function openItemForm(type, src, item) {
    if (!src) return;
    const isRest = type === 'restaurant';
    const edit = Boolean(item);
    S.itemCtx = { type, src, item };
    $('merchantItemTitle').textContent = edit ? `تعديل ${item.name || ''}` : (isRest ? '+ إضافة طبق' : '+ إضافة منتج');
    $('merchantItemSub').textContent = `في ${src.name || ''} — الصورة من الاستوديو مباشرة`;
    $('merchantItemError').classList.remove('on');
    const v = item || { available: true };
    $('merchantItemFields').innerHTML = `
      <div class="field span-2"><label>اسم ${isRest ? 'الطبق' : 'المنتج'} *</label>
        <input class="input" data-mf="name" value="${esc(v.name || '')}" placeholder="مثال: دونات" required></div>
      <div class="field"><label>العدد / الكمية</label>
        <input class="input num" data-mf="stock" type="number" min="0" step="1" value="${v.stock ?? ''}" placeholder="مثال: 1">
        <span class="small muted">تنقص مع كل طلب، وعند الصفر يصير غير متوفر. فارغ = غير محدود</span></div>
      <div class="field"><label>السعر (د.ع) *</label>
        <input class="input num" data-mf="price" type="number" min="0" step="250" value="${v.price ?? ''}" placeholder="مثال: 1000" required>
        <span class="small muted" data-qty-preview></span>
        <span class="small muted">${src.priceIncludesDelivery
          ? 'أسعار متجرك تشمل التوصيل — لن يُضاف أي رسم توصيل على الزبون'
          : 'التوصيل يُضاف على الزبون عند الطلب فوق هذا السعر'}</span></div>
      <div class="field"><label>القسم</label>
        <input class="input" data-mf="category" value="${esc(v.category || '')}" placeholder="مثال: ${isRest ? 'مشويات' : 'ألبان'}"></div>
      <div class="field span-2"><label>وصف</label>
        <textarea class="input" data-mf="description">${esc(v.description || '')}</textarea></div>
      <div class="field"><label>خصم على هذا ${isRest ? 'الطبق' : 'المنتج'} (اختياري)</label>
        <select class="input" data-mf="discountType">
          <option value="" ${!v.discountType ? 'selected' : ''}>بدون خصم</option>
          <option value="percent" ${v.discountType === 'percent' ? 'selected' : ''}>نسبة مئوية %</option>
          <option value="amount" ${v.discountType === 'amount' ? 'selected' : ''}>مبلغ ثابت (د.ع)</option>
        </select></div>
      <div class="field"><label>قيمة الخصم</label>
        <input class="input num" data-mf="discountValue" type="number" min="0" step="any"
          value="${v.discountValue ? esc(v.discountValue) : ''}" placeholder="مثال: 20 أو 2000">
        <span class="small discount-preview" data-discount-preview></span></div>
      ${isRest ? '' : `<div class="field"><label>الوحدة</label>
        <input class="input" data-mf="unit" value="${esc(v.unit || '')}" placeholder="كغم / علبة / لتر"></div>
` }
      ${T.imageFieldHtml('imageUrl', isRest ? 'صورة الطبق' : 'صورة المنتج', v.imageUrl || '')}
      <div class="field"><label>حلال (حسب تأكيدك أنت)</label>
        <select class="input" data-mf="halal"><option value="" ${v.halal == null ? 'selected' : ''}>غير محدد</option><option value="true" ${v.halal === true ? 'selected' : ''}>حلال</option><option value="false" ${v.halal === false ? 'selected' : ''}>غير حلال</option></select></div>
      <div class="field"><label>نباتي</label>
        <select class="input" data-mf="vegetarian"><option value="" ${v.vegetarian == null ? 'selected' : ''}>غير محدد</option><option value="true" ${v.vegetarian === true ? 'selected' : ''}>نباتي</option><option value="false" ${v.vegetarian === false ? 'selected' : ''}>غير نباتي</option></select></div>
      <div class="field"><label>السعرات (اختيارية)</label>
        <input class="input num" data-mf="calories" type="number" min="0" value="${v.calories ?? ''}" placeholder="اتركها فارغة إن لم تعرفها"></div>
      <div class="field"><label>مسببات حساسية</label>
        <input class="input" data-mf="allergens" value="${esc((v.allergens || []).join(','))}" placeholder="gluten,milk,egg,peanut,nuts,soy,fish,shellfish,sesame"></div>
      <label class="check-row"><input type="checkbox" data-mf="available" ${v.available !== false ? 'checked' : ''}>متوفر للطلب الآن</label>`;
    T.bindImageFields($('merchantItemFields'), () => S.token);
    const updDiscountPreview = () => {
      const f = $('merchantItemFields');
      const price = Number(f.querySelector('[data-mf="price"]').value) || 0;
      const type = f.querySelector('[data-mf="discountType"]').value || null;
      const value = Number(f.querySelector('[data-mf="discountValue"]').value) || 0;
      const box = f.querySelector('[data-discount-preview]');
      if (!type || !value || !price) { box.textContent = type ? 'أدخل قيمة الخصم لترى السعر بعد الخصم' : ''; return; }
      const d = T.itemPricing({ price, discountType: type, discountValue: value });
      box.textContent = d.finalPrice > 0 && d.hasDiscount
        ? `يراه الزبون: ${fmt(d.finalPrice)} بدل ${fmt(d.originalPrice)} (خصم ${fmtNum(d.discountPercent)}%)`
        : 'الخصم أكبر من السعر — قلّل قيمته';
    };
    const updQtyPreview = () => {
      const f = $('merchantItemFields');
      const name = f.querySelector('[data-mf="name"]').value.trim();
      const qty = f.querySelector('[data-mf="stock"]').value.trim();
      const price = Number(f.querySelector('[data-mf="price"]').value) || 0;
      const box = f.querySelector('[data-qty-preview]');
      box.textContent = name && price ? `يراه الزبون: ${qty !== '' ? fmtNum(Number(qty)) + ' ' : ''}${name} — ${fmt(price)}` : '';
    };
    $('merchantItemFields').querySelectorAll('[data-mf="price"],[data-mf="discountType"],[data-mf="discountValue"]')
      .forEach((el) => el.addEventListener('input', updDiscountPreview));
    $('merchantItemFields').querySelectorAll('[data-mf="name"],[data-mf="stock"],[data-mf="price"]')
      .forEach((el) => el.addEventListener('input', updQtyPreview));
    updDiscountPreview(); updQtyPreview();
    $('merchantItemModal').classList.add('on');
  }
  async function submitItemForm(ev) {
    ev.preventDefault();
    if (!S.itemCtx) return;
    const { type, src, item } = S.itemCtx;
    const get = (k) => {
      const el = $('merchantItemFields').querySelector(`[data-mf="${k}"]`);
      return el ? el.value.trim() : undefined;
    };
    const body = {
      name: get('name'), category: get('category'), description: get('description'),
      price: Number(get('price')),
      discountType: get('discountType') || null,
      discountValue: get('discountType') ? Number(get('discountValue')) : 0,
      imageUrl: $('merchantItemFields').querySelector('[data-ef="imageUrl"]').value,
      available: $('merchantItemFields').querySelector('[data-mf="available"]').checked,
      halal: get('halal') === '' ? null : get('halal') === 'true',
      vegetarian: get('vegetarian') === '' ? null : get('vegetarian') === 'true',
      calories: get('calories') === '' ? null : Number(get('calories')),
      allergens: get('allergens') ? get('allergens').split(',').map((x) => x.trim()).filter(Boolean) : [],
    };
    body.stock = get('stock') === '' ? null : Number(get('stock'));
    if (type !== 'restaurant') body.unit = get('unit');
    const btn = $('btnMerchantItemSave');
    btn.disabled = true;
    try {
      const base = `/api/merchant/sources/${type}/${encodeURIComponent(src.id)}/items`;
      const data = item
        ? await api(`${base}/${encodeURIComponent(item.id)}`, { method: 'PUT', body, token: S.token })
        : await api(base, { method: 'POST', body, token: S.token });
      toast(data.message || (item ? 'حُفظت التعديلات' : 'أُضيف الصنف بصورته'), 7000);
      $('merchantItemModal').classList.remove('on');
      S.itemCtx = null;
      loadAll();
    } catch (e) {
      const err = $('merchantItemError');
      err.textContent = e.message;
      err.classList.add('on');
    } finally { btn.disabled = false; }
  }

  /* إنشاء/تعديل متجر التاجر بنفسه */
  function openSourceForm(src) {
    const edit = Boolean(src);
    S.sourceCtx = { src };
    $('merchantSourceTitle').textContent = edit ? `تعديل ${src.name || 'المتجر'}` : '+ إنشاء متجر / مطعم جديد';
    $('merchantSourceSub').textContent = edit
      ? 'عدّل بيانات متجرك وصورته وإنستغرام وخيار التوصيل — تنعكس فوراً عند الزبون.'
      : 'يُربط بحسابك تلقائياً ويظهر للزبائن بعد موافقة الإدارة. جهّز قائمتك أثناء الانتظار.';
    $('merchantSourceError').classList.remove('on');
    const v = src || { isOpen: true, priceIncludesDelivery: false };
    const typeVal = edit ? (src.type === 'restaurant' ? 'restaurant'
      : src.shopKind === 'حلويات' ? 'sweets' : (src.shopKind === 'خضروات' || src.shopKind === 'خضار') ? 'vegetables'
      : src.shopKind === 'صيدلية' ? 'pharmacy'
      : (src.shopKind ? 'other' : 'market')) : 'restaurant';
    $('merchantSourceFields').innerHTML = `
      ${edit ? '' : `<div class="field"><label>نوع المتجر *</label>
        <select class="input" data-sf="type">
          <option value="restaurant" ${typeVal === 'restaurant' ? 'selected' : ''}>مطعم</option>
          <option value="market" ${typeVal === 'market' ? 'selected' : ''}>سوبر ماركت</option>
          <option value="sweets" ${typeVal === 'sweets' ? 'selected' : ''}>حلويات</option>
          <option value="vegetables" ${typeVal === 'vegetables' ? 'selected' : ''}>خضروات</option>
          <option value="pharmacy" ${typeVal === 'pharmacy' ? 'selected' : ''}>صيدلية</option>
          <option value="other" ${typeVal === 'other' ? 'selected' : ''}>غيره</option>
        </select></div>
      <div class="field"><label>نوع النشاط إن اخترت «غيره»</label>
        <input class="input" data-sf="shopKind" value="${esc(v.shopKind || '')}" placeholder="مثال: مكتبة"></div>`}
      ${edit && src.type !== 'restaurant' ? `<div class="field"><label>قسم المحل عند الزبون</label>
        <select class="input" data-sf="shopKind">
          <option value="" ${!v.shopKind ? 'selected' : ''}>سوبر ماركت</option>
          <option value="حلويات" ${v.shopKind === 'حلويات' ? 'selected' : ''}>حلويات</option>
          <option value="خضروات" ${(v.shopKind === 'خضروات' || v.shopKind === 'خضار') ? 'selected' : ''}>خضروات</option>
          <option value="صيدلية" ${v.shopKind === 'صيدلية' ? 'selected' : ''}>صيدلية</option>
          ${v.shopKind && !['حلويات', 'خضروات', 'خضار', 'صيدلية'].includes(v.shopKind)
            ? `<option value="${esc(v.shopKind)}" selected>${esc(v.shopKind)}</option>` : ''}
        </select></div>` : ''}
      <div class="field"><label>اسم المتجر / المطعم *</label>
        <input class="input" data-sf="name" value="${esc(v.name || '')}" required></div>
      <div class="field"><label>التصنيف</label>
        <input class="input" data-sf="category" value="${esc(v.category || '')}" placeholder="مثال: مشويات / مواد غذائية"></div>
      <div class="field span-2"><label>وصف يظهر للزبائن</label>
        <textarea class="input" data-sf="description">${esc(v.description || '')}</textarea></div>
      <div class="field span-2"><label>العنوان</label>
        <input class="input" data-sf="address" value="${esc(v.address || '')}" placeholder="الحي، الشارع، أقرب نقطة دالة"></div>
      <div class="field"><label>خط العرض (lat)</label>
        <input class="input num ltr" data-sf="lat" type="number" step="any" value="${v.lat ?? ''}"></div>
      <div class="field"><label>خط الطول (lng)</label>
        <input class="input num ltr" data-sf="lng" type="number" step="any" value="${v.lng ?? ''}"></div>
      <div class="field span-2">
        <button class="btn btn-outline btn-sm" type="button" id="btnSourceMyLocation">${icon('target')} تحديد موقعي الحالي كموقع المتجر</button>
        <span class="small muted">قف عند متجرك واضغط الزر ليُحفظ موقعه على الخريطة بدقة للدلفري والزبون.</span>
      </div>
      ${T.imageFieldHtml('imageUrl', 'صورة المتجر / المطعم', v.imageUrl || '')}
      <div class="field"><label>وقت الفتح</label>
        <input class="input" data-sf="openTime" type="time" value="${esc(v.openTime || '')}"></div>
      <div class="field"><label>وقت الإغلاق</label>
        <input class="input" data-sf="closeTime" type="time" value="${esc(v.closeTime || '')}"></div>
      <div class="field"><label>الحد الأدنى للطلب (د.ع)</label>
        <input class="input num" data-sf="minOrder" type="number" min="0" step="250" value="${v.minOrder ?? 0}"></div>
      <div class="field"><label>رسم توصيل خاص (اختياري)</label>
        <input class="input num" data-sf="deliveryFee" type="number" min="0" step="250" value="${v.deliveryFee ?? ''}" placeholder="فارغ = تسعيرة وصلني العامة"></div>
      <div class="field span-2"><label>صفحة إنستغرام</label>
        <input class="input ltr" data-sf="instagram" value="${esc(v.instagram ? '@' + v.instagram : '')}" placeholder="@my.restaurant أو رابط الصفحة">
        <span class="small muted">يظهر زر إنستغرام أنيق في صفحة متجرك عند الزبون يفتح صفحتك.</span></div>
      <label class="check-row span-2"><input type="checkbox" data-sf="priceIncludesDelivery" ${v.priceIncludesDelivery ? 'checked' : ''}>
        أسعاري تشمل التوصيل (لا يُضاف أي رسم توصيل على الزبون، وتتحمّله أنت من أسعارك)</label>
      <label class="check-row"><input type="checkbox" data-sf="isOpen" ${v.isOpen !== false ? 'checked' : ''}>مفتوح لاستقبال الطلبات</label>`;
    T.bindImageFields($('merchantSourceFields'), () => S.token);
    const locBtn = $('btnSourceMyLocation');
    if (locBtn) locBtn.addEventListener('click', () => {
      if (!navigator.geolocation) { toast('جهازك لا يدعم تحديد الموقع'); return; }
      locBtn.disabled = true;
      navigator.geolocation.getCurrentPosition((pos) => {
        $('merchantSourceFields').querySelector('[data-sf="lat"]').value = pos.coords.latitude.toFixed(6);
        $('merchantSourceFields').querySelector('[data-sf="lng"]').value = pos.coords.longitude.toFixed(6);
        toast('حُدد موقع المتجر من موقعك الحالي');
        locBtn.disabled = false;
      }, () => { toast('تعذّر تحديد الموقع — فعّل إذن الموقع أو أدخل الإحداثيات يدوياً'); locBtn.disabled = false; },
      { enableHighAccuracy: true, timeout: 12000 });
    });
    $('merchantSourceModal').classList.add('on');
  }
  async function submitSourceForm(ev) {
    ev.preventDefault();
    if (!S.sourceCtx) return;
    const src = S.sourceCtx.src;
    const get = (k) => {
      const el = $('merchantSourceFields').querySelector(`[data-sf="${k}"]`);
      return el ? el.value.trim() : undefined;
    };
    const body = {
      name: get('name'), category: get('category'), description: get('description'),
      address: get('address'), shopKind: get('shopKind'),
      lat: get('lat') === '' || get('lat') === undefined ? null : Number(get('lat')),
      lng: get('lng') === '' || get('lng') === undefined ? null : Number(get('lng')),
      imageUrl: $('merchantSourceFields').querySelector('[data-ef="imageUrl"]').value,
      openTime: get('openTime'), closeTime: get('closeTime'),
      minOrder: Number(get('minOrder') || 0),
      deliveryFee: get('deliveryFee') === '' || get('deliveryFee') === undefined ? null : Number(get('deliveryFee')),
      instagram: get('instagram'),
      priceIncludesDelivery: $('merchantSourceFields').querySelector('[data-sf="priceIncludesDelivery"]').checked,
      isOpen: $('merchantSourceFields').querySelector('[data-sf="isOpen"]').checked,
    };
    if (!src) body.type = get('type');
    const btn = $('btnMerchantSourceSave');
    btn.disabled = true;
    try {
      if (src) {
        await api(`/api/merchant/sources/${src.type}/${encodeURIComponent(src.id)}`,
          { method: 'PUT', body, token: S.token });
        toast('حُفظت بيانات متجرك وانعكست عند الزبون');
      } else {
        const data = await api('/api/merchant/sources', { method: 'POST', body, token: S.token });
        toast(data.message || 'أُنشئ متجرك بانتظار موافقة الإدارة');
      }
      $('merchantSourceModal').classList.remove('on');
      S.sourceCtx = null;
      loadAll();
    } catch (e) {
      const err = $('merchantSourceError');
      err.textContent = e.message;
      err.classList.add('on');
    } finally { btn.disabled = false; }
  }

  async function loadReport() {
    if (S.reportLoading || !S.token) return;
    S.reportLoading = true;
    try {
      S.report = await api(`/api/merchant/report?period=${encodeURIComponent(S.reportPeriod)}`, { token: S.token });
    } catch { S.report = null; }
    S.reportLoading = false;
    renderReport();
    if (S.merchant) renderDashboard();
  }
  function renderReport() {
    const wrap = $('merchantReport');
    if (!wrap) return;
    const periods = [['day', 'اليوم'], ['week', 'آخر 7 أيام']];
    const head = `<div class="card merchant-card">
      <h3>${icon('chart')} تقاريري وتسوياتي</h3>
      <div class="m-report-periods" style="margin-top:12px">
        ${periods.map(([k, lbl]) => `<button type="button" data-m-period="${k}" class="${S.reportPeriod === k ? 'on' : ''}">${lbl}</button>`).join('')}
      </div>`;
    if (!S.report) {
      wrap.innerHTML = head + '<div class="m-empty-note">جارٍ تحميل تقريرك…</div></div>';
    } else {
      const st = S.report.statement || {};
      const settlements = S.report.settlements || [];
      wrap.innerHTML = head + `
      <div class="m-stat-grid">
        <div class="m-stat gold"><span>مبيعات الفترة (أصناف مسلّمة)</span><b class="num">${fmt(st.sales || 0)}</b></div>
        <div class="m-stat"><span>طلبات مسلّمة بالفترة</span><b class="num">${fmtNum(st.orders || 0)}</b></div>
        <div class="m-stat"><span>مبيعات نقدية</span><b class="num">${fmt(st.cashSales || 0)}</b></div>
        <div class="m-stat"><span>مبيعات إلكترونية</span><b class="num">${fmt(st.electronicSales || 0)}</b></div>
        <div class="m-stat"><span>خصومات أصنافك بالفترة</span><b class="num">${fmt(st.itemDiscounts || 0)}</b></div>
        <div class="m-stat"><span>رسوم توصيل بالفترة</span><b class="num">${fmt(st.deliveryFees || 0)}</b></div>
        <div class="m-stat gold"><span>المستحق لك الآن (لم يُسوَّ بعد)</span><b class="num">${fmt(st.outstanding || 0)}</b></div>
        <div class="m-stat"><span>سُوّي لك حتى الآن</span><b class="num">${fmt(st.settlementsPaidTotal || 0)}</b></div>
      </div>
      <h3 style="margin-top:18px">${icon('wallet')} آخر التسويات المستلمة</h3>
      ${settlements.length ? settlements.slice(0, 10).map((x) => `
        <div class="m-settle-row">
          <span class="m-row-ic" style="width:40px;height:40px;flex:none;border-radius:13px;display:grid;place-items:center;background:var(--m-soft);color:var(--m-violet)">${icon('cash')}</span>
          <span class="m-row-main"><b class="num">${fmt(x.amount)}</b>
          <span>${fmtDateTime(x.paidAt)}${x.note ? ' • ' + esc(x.note) : ''}</span></span>
        </div>`).join('')
        : '<div class="m-empty-note">لا تسويات مستلمة بعد — عندما تسوّي الإدارة مستحقاتك ستظهر هنا بتاريخها ومبلغها.</div>'}
    </div>`;
    }
    wrap.querySelectorAll('[data-m-period]').forEach((el) => el.addEventListener('click', () => {
      if (S.reportPeriod === el.dataset.mPeriod) return;
      S.reportPeriod = el.dataset.mPeriod;
      S.report = null;
      renderReport();
      loadReport();
    }));
  }
  function renderAccount() {
    renderReport();
    if (!S.report && !S.reportLoading) loadReport();
    $('merchantAccountInfo').innerHTML = `<div class="card merchant-card">
      <h3>${icon('store')} حسابك</h3>
      <p style="line-height:1.9">${esc(S.merchant.name || '')}<br>
      <span class="num muted">${esc(S.merchant.phone || '')}</span><br>
      متاجرك: ${esc((S.merchant.sources || []).map((x) => x.name
        + (x.approvalStatus === 'pending' ? ' (بانتظار موافقة الإدارة)' : x.approvalStatus === 'rejected' ? ' (مرفوض)' : '')).join('، ')
        || 'لا شيء بعد — أنشئ متجرك من تبويب «متجري»')}</p>
      <button id="btnMerchantLogout2" class="btn btn-danger" type="button" style="max-width:280px">${icon('logout')} تسجيل الخروج</button>
    </div>`;
    $('btnMerchantLogout2').addEventListener('click', () => logout(true));
    T.mountSupportContact($('merchantSupport'));
    $('merchantChangePassword').innerHTML = T.changePasswordHtml();
    T.bindChangePassword($('merchantChangePassword'), () => S.token);
  }

  $('btnMerchantOpenToggle').addEventListener('click', async (ev) => {
    const btn = ev.currentTarget;
    if (!S.sources.length) { goTab('menu'); toast('أنشئ متجرك أولاً ثم افتحه لاستقبال الطلبات'); return; }
    const target = !S.sources.every((x) => x.isOpen !== false);
    btn.disabled = true;
    try {
      for (const src of S.sources.filter((x) => (x.isOpen !== false) !== target)) {
        await api(`/api/merchant/sources/${src.type}/${encodeURIComponent(src.id)}/open`,
          { method: 'PUT', body: { isOpen: target }, token: S.token });
      }
      toast(target ? 'المتجر مفتوح لاستقبال الطلبات' : 'المتجر مغلق — لن تصلك طلبات جديدة');
      await loadAll();
    } catch (e) { toast(e.message); }
    btn.disabled = false;
  });
  document.querySelectorAll('[data-mtab]').forEach((el) => el.addEventListener('click', () => {
    document.querySelectorAll('[data-mtab]').forEach((x) => x.classList.toggle('on', x === el));
    document.querySelectorAll('.merchant-sec').forEach((x) => x.classList.remove('on'));
    const sec = $('mtab' + el.dataset.mtab.charAt(0).toUpperCase() + el.dataset.mtab.slice(1));
    if (sec) sec.classList.add('on');
    if (el.dataset.mtab === 'account') {
      loadReport();
      if (el.dataset.walletNav) setTimeout(() => {
        const r = $('merchantReport'); if (r) r.scrollIntoView({ behavior: 'smooth', block: 'start' });
      }, 80);
    }
    window.scrollTo({ top: 0, behavior: 'smooth' });
  }));
  T.bindPushButton($('btnPushM'), () => S.token);
  T.bindNotificationBell($('btnBellM'), { getToken: () => S.token, app: 'merchant', badge: $('bellCountM') });
  $('formMerchantLogin').addEventListener('submit', login);
  $('btnMerchantLogout').addEventListener('click', () => logout(true));
  $('btnMerchantRefresh').addEventListener('click', loadAll);
  $('merchantItemForm').addEventListener('submit', submitItemForm);
  $('merchantSourceForm').addEventListener('submit', submitSourceForm);
  $('btnMerchantSourceCancel').addEventListener('click', () => {
    $('merchantSourceModal').classList.remove('on');
    S.sourceCtx = null;
  });
  $('btnMerchantItemCancel').addEventListener('click', () => {
    $('merchantItemModal').classList.remove('on');
    S.itemCtx = null;
  });

  const saved = session.get('merchant');
  if (saved && saved.token) {
    S.token = saved.token;
    enterApp();
  } else {
    T.hideBootSplash(); /* v51: الدخول فوراً، والكوكي خلفياً */
    T.verifyWithRetry('/api/merchant/me', null, 2)
      .then((me) => {
        if (me && me.token) {
          S.token = me.token;
          session.set('merchant', { token: S.token, sessionExpiresAt: me.sessionExpiresAt || null });
          enterApp();
        } else T.hideBootSplash();
      })
      .catch(() => T.hideBootSplash());
  }
})();
