package com.reel.cinema.ui.theme

import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Shapes
import androidx.compose.material3.Typography
import androidx.compose.material3.darkColorScheme
import androidx.compose.runtime.Composable
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.text.TextStyle
import androidx.compose.ui.text.font.FontFamily
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp

val ReelBlack = Color(0xFF141414)
val ReelSurface = Color(0xFF1E1E1E)
val ReelSurfaceElevated = Color(0xFF282828)
val ReelRed = Color(0xFFE50914)
val ReelGold = Color(0xFFD8B979)
val ReelTextPrimary = Color(0xFFF5F5F7)
val ReelTextMuted = Color(0xFFA0A0A8)
val ReelGreen = Color(0xFF2ECC71)
val ReelDivider = Color(0xFF2E2E32)

private val ReelDarkColorScheme = darkColorScheme(
    primary = ReelRed,
    onPrimary = Color.White,
    secondary = ReelGold,
    onSecondary = Color.Black,
    background = ReelBlack,
    onBackground = ReelTextPrimary,
    surface = ReelSurface,
    onSurface = ReelTextPrimary,
    surfaceVariant = ReelSurfaceElevated,
    onSurfaceVariant = ReelTextMuted,
    outline = ReelDivider
)

private val ReelTypography = Typography(
    headlineLarge = TextStyle(
        fontFamily = FontFamily.SansSerif,
        fontWeight = FontWeight.ExtraBold,
        fontSize = 28.sp,
        lineHeight = 34.sp,
        letterSpacing = (-0.5).sp
    ),
    headlineSmall = TextStyle(
        fontFamily = FontFamily.SansSerif,
        fontWeight = FontWeight.Bold,
        fontSize = 20.sp,
        lineHeight = 26.sp
    ),
    titleMedium = TextStyle(
        fontFamily = FontFamily.SansSerif,
        fontWeight = FontWeight.SemiBold,
        fontSize = 16.sp,
        lineHeight = 22.sp
    ),
    bodyMedium = TextStyle(
        fontFamily = FontFamily.SansSerif,
        fontWeight = FontWeight.Normal,
        fontSize = 14.sp,
        lineHeight = 20.sp
    ),
    labelMedium = TextStyle(
        fontFamily = FontFamily.SansSerif,
        fontWeight = FontWeight.Medium,
        fontSize = 12.sp,
        lineHeight = 16.sp
    ),
    labelSmall = TextStyle(
        fontFamily = FontFamily.SansSerif,
        fontWeight = FontWeight.Medium,
        fontSize = 11.sp,
        lineHeight = 14.sp
    )
)

private val ReelShapes = Shapes(
    small = RoundedCornerShape(6.dp),
    medium = RoundedCornerShape(10.dp),
    large = RoundedCornerShape(14.dp)
)

@Composable
fun ReelTheme(content: @Composable () -> Unit) {
    MaterialTheme(
        colorScheme = ReelDarkColorScheme,
        typography = ReelTypography,
        shapes = ReelShapes,
        content = content
    )
}
