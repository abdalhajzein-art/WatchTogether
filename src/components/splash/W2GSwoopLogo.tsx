import { memo, useEffect, useRef } from 'react';
import { useWindowDimensions } from 'react-native';
import Animated, {
  cancelAnimation,
  Easing,
  Extrapolation,
  interpolate,
  runOnJS,
  useAnimatedStyle,
  useSharedValue,
  withDelay,
  withTiming,
} from 'react-native-reanimated';
import Svg, { G, Path, Text as SvgText } from 'react-native-svg';

/** Animated splash logo for WatchTogether (W2G). */
export const LOGO_VB_W = 1200;
export const LOGO_VB_H = 540;
export const LOGO_WIDTH_RATIO = 0.62;
export const LOGO_MAX_WIDTH = 340;

const FILL = '#E50914';
export const WORD_REVEAL_MS = 900;
export const TOTAL_MS = 1650;

export const splashLogoSize = (windowWidth: number) => {
  const width = Math.min(windowWidth * LOGO_WIDTH_RATIO, LOGO_MAX_WIDTH);
  return { width, height: width * (LOGO_VB_H / LOGO_VB_W) };
};

interface W2GSwoopLogoProps {
  onDrawEnd: () => void;
}

export const W2GSwoopLogo = memo(function W2GSwoopLogo({
  onDrawEnd,
}: W2GSwoopLogoProps) {
  const { width: windowWidth } = useWindowDimensions();
  const { width, height } = splashLogoSize(windowWidth);

  const logoProgress = useSharedValue(0);
  const subProgress = useSharedValue(0);
  const didFinishRef = useRef(false);
  const onDrawEndRef = useRef(onDrawEnd);
  onDrawEndRef.current = onDrawEnd;

  useEffect(() => {
    logoProgress.value = withTiming(1, {
      duration: 850,
      easing: Easing.out(Easing.cubic),
    });
    subProgress.value = withDelay(
      500,
      withTiming(
        1,
        { duration: 600, easing: Easing.out(Easing.cubic) },
        (finished) => {
          if (finished && !didFinishRef.current) {
            didFinishRef.current = true;
            runOnJS(onDrawEndRef.current)();
          }
        },
      ),
    );
    const fallback = setTimeout(() => {
      if (!didFinishRef.current) {
        didFinishRef.current = true;
        onDrawEndRef.current();
      }
    }, TOTAL_MS + 120);
    return () => {
      clearTimeout(fallback);
      cancelAnimation(logoProgress);
      cancelAnimation(subProgress);
    };
  }, [logoProgress, subProgress]);

  const markStyle = useAnimatedStyle(() => {
    const scale = interpolate(
      logoProgress.value,
      [0, 0.7, 1],
      [1.35, 0.96, 1],
      Extrapolation.CLAMP,
    );
    return {
      opacity: interpolate(logoProgress.value, [0, 0.45], [0, 1], Extrapolation.CLAMP),
      transform: [{ scale }],
    };
  });

  const subtitleStyle = useAnimatedStyle(() => ({
    opacity: subProgress.value,
    transform: [
      {
        translateY: interpolate(
          subProgress.value,
          [0, 1],
          [14, 0],
          Extrapolation.CLAMP,
        ),
      },
    ],
  }));

  return (
    <Animated.View style={{ width, height, alignItems: 'center', justifyContent: 'center' }}>
      <Animated.View style={markStyle}>
        <Svg
          width={width}
          height={height * 0.76}
          viewBox="0 0 1200 410"
          accessibilityLabel="W2G"
        >
          <G>
            {/* W */}
            <Path
              d="M65 30 H155 L220 295 L285 60 H355 L420 295 L485 30 H575 L465 395 H380 L320 180 L260 395 H175 Z"
              fill={FILL}
            />
            {/* 2 */}
            <Path
              d="M610 140 C610 62 668 15 752 15 C834 15 888 60 888 132 C888 188 852 230 792 278 L722 330 H890 V395 H598 V338 L738 224 C784 186 802 162 802 134 C802 102 780 82 748 82 C714 82 694 104 694 140 Z"
              fill={FILL}
            />
            {/* G */}
            <Path
              d="M1135 185 V325 C1102 376 1046 406 978 406 C882 406 815 340 815 212 C815 86 884 15 984 15 C1060 15 1116 56 1134 126 H1044 C1032 96 1012 82 982 82 C932 82 902 128 902 212 C902 296 932 340 982 340 C1018 340 1046 324 1058 296 V252 H978 V185 Z"
              fill={FILL}
            />
          </G>
        </Svg>
      </Animated.View>
      <Animated.View style={subtitleStyle}>
        <Svg width={width} height={height * 0.24} viewBox="0 0 1200 120">
          <SvgText
            x="600"
            y="76"
            fill="#FFFFFF"
            fontSize="64"
            fontWeight="700"
            letterSpacing="18"
            textAnchor="middle"
          >
            WATCH TOGETHER
          </SvgText>
        </Svg>
      </Animated.View>
    </Animated.View>
  );
});
