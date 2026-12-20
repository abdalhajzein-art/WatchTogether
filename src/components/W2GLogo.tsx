import Svg, { G, Path, Text as SvgText } from 'react-native-svg';

/** Brand logo for WatchTogether (W2G). RN `Image` cannot paint SVG. */
export const W2G_LOGO_VB_W = 1200;
export const W2G_LOGO_VB_H = 520;
const FILL = '#E50914';

interface W2GLogoProps {
  width: number;
  height?: number;
}

export const W2GLogo = ({ width, height }: W2GLogoProps) => {
  const h = height ?? Math.round((width * W2G_LOGO_VB_H) / W2G_LOGO_VB_W);
  return (
    <Svg
      width={width}
      height={h}
      viewBox={`0 0 ${W2G_LOGO_VB_W} ${W2G_LOGO_VB_H}`}
      accessibilityLabel="WatchTogether W2G"
    >
      <G>
        {/* W */}
        <Path
          d="M65 80 H155 L220 345 L285 110 H355 L420 345 L485 80 H575 L465 445 H380 L320 230 L260 445 H175 Z"
          fill={FILL}
        />
        {/* 2 */}
        <Path
          d="M610 190 C610 112 668 65 752 65 C834 65 888 110 888 182 C888 238 852 280 792 328 L722 380 H890 V445 H598 V388 L738 274 C784 236 802 212 802 184 C802 152 780 132 748 132 C714 132 694 154 694 190 Z"
          fill={FILL}
        />
        {/* G */}
        <Path
          d="M1135 235 V375 C1102 426 1046 456 978 456 C882 456 815 390 815 262 C815 136 884 65 984 65 C1060 65 1116 106 1134 176 H1044 C1032 146 1012 132 982 132 C932 132 902 178 902 262 C902 346 932 390 982 390 C1018 390 1046 374 1058 346 V302 H978 V235 Z"
          fill={FILL}
        />
        <SvgText
          x={W2G_LOGO_VB_W / 2}
          y={506}
          fill="#FFFFFF"
          fontSize={44}
          fontWeight="700"
          letterSpacing={12}
          textAnchor="middle"
        >
          WATCH TOGETHER
        </SvgText>
      </G>
    </Svg>
  );
};
