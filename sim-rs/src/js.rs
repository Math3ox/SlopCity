//! Petites fonctions qui reproduisent exactement le calcul de JavaScript (arrondis,
//! conversions des tableaux typés, générateur pseudo-aléatoire). Elles gardent la
//! simulation identique à l'ancienne version TypeScript : mêmes cartes, mêmes tirages.

/// `Math.round` : arrondi à l'entier le plus proche, les demis vers +∞.
#[inline]
pub fn round(x: f64) -> f64 {
    let f = x.floor();
    if x - f >= 0.5 {
        f + 1.0
    } else {
        f
    }
}

/// Valeur écrite dans un `Uint8Array` (troncature puis modulo 256).
#[inline]
pub fn to_u8(x: f64) -> u8 {
    if !x.is_finite() {
        return 0;
    }
    (x.trunc().rem_euclid(256.0)) as u8
}

/// Valeur écrite dans un `Uint16Array`.
#[inline]
pub fn to_u16(x: f64) -> u16 {
    if !x.is_finite() {
        return 0;
    }
    (x.trunc().rem_euclid(65536.0)) as u16
}

/// `x >>> 0`.
#[inline]
pub fn to_u32(x: f64) -> u32 {
    if !x.is_finite() {
        return 0;
    }
    (x.trunc().rem_euclid(4294967296.0)) as u32
}

/// `x | 0`.
#[inline]
pub fn to_i32(x: f64) -> i32 {
    to_u32(x) as i32
}

/// `Math.hypot` à deux arguments, avec l'algorithme de V8 (somme de Kahan mise à l'échelle).
pub fn hypot(a: f64, b: f64) -> f64 {
    let a = a.abs();
    let b = b.abs();
    let max = a.max(b);
    if max == 0.0 {
        return 0.0;
    }
    let mut sum = 0.0;
    let mut compensation = 0.0;
    for v in [a, b] {
        let n = v / max;
        let summand = n * n - compensation;
        let preliminary = sum + summand;
        compensation = (preliminary - sum) - summand;
        sum = preliminary;
    }
    sum.sqrt() * max
}

/// Générateur pseudo-aléatoire reproductible (mulberry32), identique à `createRng`.
#[derive(Clone, Debug)]
pub struct Rng {
    a: u32,
}

impl Rng {
    /// `seed` est converti comme `seed >>> 0`.
    pub fn new(seed: f64) -> Self {
        Rng { a: to_u32(seed) }
    }

    pub fn from_u32(seed: u32) -> Self {
        Rng { a: seed }
    }

    /// Nombre dans [0, 1).
    #[inline]
    pub fn next(&mut self) -> f64 {
        self.a = self.a.wrapping_add(0x6d2b79f5);
        let mut t = self.a;
        t = (t ^ (t >> 15)).wrapping_mul(t | 1);
        t ^= t.wrapping_add((t ^ (t >> 7)).wrapping_mul(t | 61));
        ((t ^ (t >> 14)) as f64) / 4294967296.0
    }

    pub fn state(&self) -> u32 {
        self.a
    }
}

/// Nombre lisible à la française avec au plus une décimale (`toLocaleString('fr-FR', { maximumFractionDigits: 1 })`).
pub fn fr_one_decimal(x: f64) -> String {
    let tenths = round(x * 10.0);
    let neg = tenths < 0.0;
    let t = tenths.abs() as i64;
    let int = t / 10;
    let frac = t % 10;
    let mut digits = int.to_string();
    // Espace insécable fine comme séparateur des milliers.
    if digits.len() > 3 {
        let mut out = String::new();
        let bytes: Vec<char> = digits.chars().collect();
        for (k, c) in bytes.iter().enumerate() {
            if k > 0 && (bytes.len() - k) % 3 == 0 {
                out.push('\u{202f}');
            }
            out.push(*c);
        }
        digits = out;
    }
    let sign = if neg && (int > 0 || frac > 0) {
        "-"
    } else {
        ""
    };
    if frac == 0 {
        format!("{sign}{digits}")
    } else {
        format!("{sign}{digits},{frac}")
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn round_comme_js() {
        assert_eq!(round(2.5), 3.0);
        assert_eq!(round(-2.5), -2.0);
        assert_eq!(round(-2.6), -3.0);
        assert_eq!(round(0.49999999999999994), 0.0);
    }

    #[test]
    fn conversions() {
        assert_eq!(to_u8(256.0), 0);
        assert_eq!(to_u8(-1.0), 255);
        assert_eq!(to_u8(3.9), 3);
        assert_eq!(to_u32(-1.0), 4294967295);
        assert_eq!(to_i32(4294967295.0), -1);
    }

    #[test]
    fn mulberry32_connu() {
        // Valeurs relevées avec createRng(1) en TypeScript.
        let mut r = Rng::new(1.0);
        let a = r.next();
        let b = r.next();
        assert!((a - 0.6270739405881613).abs() < 1e-16, "{a}");
        assert!((b - 0.002735721180215478).abs() < 1e-16, "{b}");
    }

    #[test]
    fn decimales() {
        assert_eq!(fr_one_decimal(9.0), "9");
        assert_eq!(fr_one_decimal(8.25), "8,3");
        assert_eq!(fr_one_decimal(12.04), "12");
    }
}

fn high_word(x: f64) -> u32 {
    (x.to_bits() >> 32) as u32
}

fn with_high_word(x: f64, hi: u32) -> f64 {
    f64::from_bits(((hi as u64) << 32) | (x.to_bits() & 0xffff_ffff))
}

/// `expm1` de fdlibm, tel que V8 l'utilise.
#[allow(clippy::excessive_precision)]
pub fn expm1(mut x: f64) -> f64 {
    const ONE: f64 = 1.0;
    const TINY: f64 = 1.0e-300;
    const HUGE: f64 = 1.0e300;
    const O_THRESHOLD: f64 = 7.09782712893383973096e+02;
    const LN2_HI: f64 = 6.93147180369123816490e-01;
    const LN2_LO: f64 = 1.90821492927058770002e-10;
    const INVLN2: f64 = 1.44269504088896338700e+00;
    const Q1: f64 = -3.33333333333331316428e-02;
    const Q2: f64 = 1.58730158725481460165e-03;
    const Q3: f64 = -7.93650757867487942473e-05;
    const Q4: f64 = 4.00821782732936239552e-06;
    const Q5: f64 = -2.01099218183624371326e-07;

    let mut hx = high_word(x);
    let xsb = hx & 0x8000_0000;
    hx &= 0x7fff_ffff;

    if hx >= 0x4043_687a {
        if hx >= 0x4086_2e42 {
            if hx >= 0x7ff0_0000 {
                let low = x.to_bits() as u32;
                if ((hx & 0xfffff) | low) != 0 {
                    return x + x;
                }
                return if xsb == 0 { x } else { -1.0 };
            }
            if x > O_THRESHOLD {
                return HUGE * HUGE;
            }
        }
        if xsb != 0 && x + TINY < 0.0 {
            return TINY - ONE;
        }
    }

    let k: i32;
    let mut c = 0.0;
    if hx > 0x3fd6_2e42 {
        let (hi, lo);
        if hx < 0x3ff0_a2b2 {
            if xsb == 0 {
                hi = x - LN2_HI;
                lo = LN2_LO;
                k = 1;
            } else {
                hi = x + LN2_HI;
                lo = -LN2_LO;
                k = -1;
            }
        } else {
            k = (INVLN2 * x + if xsb == 0 { 0.5 } else { -0.5 }) as i32;
            let t = k as f64;
            hi = x - t * LN2_HI;
            lo = t * LN2_LO;
        }
        x = hi - lo;
        c = (hi - x) - lo;
    } else if hx < 0x3c90_0000 {
        let t = HUGE + x;
        return x - (t - (HUGE + x));
    } else {
        k = 0;
    }

    let hfx = 0.5 * x;
    let hxs = x * hfx;
    let r1 = ONE + hxs * (Q1 + hxs * (Q2 + hxs * (Q3 + hxs * (Q4 + hxs * Q5))));
    let mut t = 3.0 - r1 * hfx;
    let mut e = hxs * ((r1 - t) / (6.0 - x * t));
    if k == 0 {
        return x - (x * e - hxs);
    }
    let twopk = f64::from_bits(((0x3ff0_0000u32.wrapping_add((k << 20) as u32)) as u64) << 32);
    e = x * (e - c) - c;
    e -= hxs;
    if k == -1 {
        return 0.5 * (x - e) - 0.5;
    }
    if k == 1 {
        if x < -0.25 {
            return -2.0 * (e - (x + 0.5));
        }
        return ONE + 2.0 * (x - e);
    }
    if k <= -2 || k > 56 {
        let mut y = ONE - (e - x);
        if k == 1024 {
            y = y * 2.0 * 8.98846567431158e+307;
        } else {
            y *= twopk;
        }
        return y - ONE;
    }
    let y;
    if k < 20 {
        t = with_high_word(ONE, 0x3ff0_0000 - (0x20_0000 >> k));
        y = (t - (e - x)) * twopk;
    } else {
        t = with_high_word(ONE, ((0x3ff - k) << 20) as u32);
        y = ((x - (e + t)) + ONE) * twopk;
    }
    y
}

/// `Math.tanh` (fdlibm, comme V8).
pub fn tanh(x: f64) -> f64 {
    const ONE: f64 = 1.0;
    const TWO: f64 = 2.0;
    const TINY: f64 = 1.0e-300;
    const HUGE: f64 = 1.0e300;
    let jx = high_word(x) as i32;
    let ix = jx & 0x7fff_ffff;
    if ix >= 0x7ff0_0000 {
        return if jx >= 0 {
            ONE / x + ONE
        } else {
            ONE / x - ONE
        };
    }
    let z;
    if ix < 0x4036_0000 {
        if ix < 0x3e30_0000 && HUGE + x > ONE {
            return x;
        }
        if ix >= 0x3ff0_0000 {
            let t = expm1(TWO * x.abs());
            z = ONE - TWO / (t + TWO);
        } else {
            let t = expm1(-TWO * x.abs());
            z = -t / (t + TWO);
        }
    } else {
        z = ONE - TINY;
    }
    if jx >= 0 {
        z
    } else {
        -z
    }
}

#[cfg(test)]
mod tanh_tests {
    #[test]
    fn tanh_comme_v8() {
        // Valeurs relevées avec Math.tanh dans Node 22.
        for (x, expected) in [
            (0.5, 0.46211715726000974),
            (-1.7, -0.935409070603099),
            (3.2, 0.9966823978396512),
            (0.01, 0.00999966667999946),
            (25.0, 1.0),
        ] {
            assert_eq!(super::tanh(x), expected, "tanh({x})");
        }
    }
}
