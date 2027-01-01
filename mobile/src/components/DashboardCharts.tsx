import React, { useState } from 'react';
import { LayoutChangeEvent, StyleSheet, Text, View } from 'react-native';
import Svg, { Circle, G, Line, Path, Rect, Text as SvgText } from 'react-native-svg';
import type { CategoryBreakdownItem, SpendingTrendPoint } from '../types';

function formatCompactInr(value: number): string {
  if (!Number.isFinite(value) || value === 0) {
    return '₹0';
  }
  const sign = value < 0 ? '-' : '';
  const abs = Math.abs(value);
  if (abs >= 100000) {
    return `${sign}₹${(abs / 100000).toFixed(abs % 100000 === 0 ? 0 : 1)}L`;
  }
  if (abs >= 1000) {
    return `${sign}₹${(abs / 1000).toFixed(abs % 1000 === 0 ? 0 : 1)}k`;
  }
  return `${sign}₹${Math.round(abs)}`;
}

function polarToCartesian(
  cx: number,
  cy: number,
  radius: number,
  angleInDegrees: number
): { x: number; y: number } {
  const angleInRadians = ((angleInDegrees - 90) * Math.PI) / 180;
  return {
    x: cx + radius * Math.cos(angleInRadians),
    y: cy + radius * Math.sin(angleInRadians),
  };
}

function describeDonutSlice(
  cx: number,
  cy: number,
  outerRadius: number,
  innerRadius: number,
  startAngle: number,
  endAngle: number
): string {
  const outerStart = polarToCartesian(cx, cy, outerRadius, endAngle);
  const outerEnd = polarToCartesian(cx, cy, outerRadius, startAngle);
  const innerStart = polarToCartesian(cx, cy, innerRadius, startAngle);
  const innerEnd = polarToCartesian(cx, cy, innerRadius, endAngle);
  const largeArcFlag = endAngle - startAngle <= 180 ? 0 : 1;

  return [
    `M ${outerStart.x} ${outerStart.y}`,
    `A ${outerRadius} ${outerRadius} 0 ${largeArcFlag} 0 ${outerEnd.x} ${outerEnd.y}`,
    `L ${innerStart.x} ${innerStart.y}`,
    `A ${innerRadius} ${innerRadius} 0 ${largeArcFlag} 1 ${innerEnd.x} ${innerEnd.y}`,
    'Z',
  ].join(' ');
}

export interface CategoryPieChartProps {
  data: CategoryBreakdownItem[];
  totalSpent: number;
  size?: number;
}

/** SVG donut/pie chart displaying category spending breakdown with centered total. */
export const CategoryPieChart: React.FC<CategoryPieChartProps> = ({
  data,
  totalSpent,
  size = 180,
}) => {
  const positiveItems = data.filter((item) => Number(item.total) > 0);
  const total = positiveItems.reduce((sum, item) => sum + Number(item.total), 0);

  if (positiveItems.length === 0 || total <= 0) {
    return null;
  }

  const center = size / 2;
  const outerRadius = size / 2 - 6;
  const innerRadius = outerRadius * 0.58;
  const ringRadius = (outerRadius + innerRadius) / 2;
  const ringWidth = outerRadius - innerRadius;

  let currentAngle = 0;

  return (
    <View style={styles.pieContainer}>
      <View style={{ width: size, height: size }}>
        <Svg width={size} height={size}>
          <G>
            {positiveItems.length === 1 ? (
              <Circle
                cx={center}
                cy={center}
                r={ringRadius}
                stroke={positiveItems[0].color || '#4f46e5'}
                strokeWidth={ringWidth}
                fill="none"
              />
            ) : (
              positiveItems.map((item, index) => {
                const value = Number(item.total);
                const sweep = (value / total) * 360;
                const startAngle = currentAngle;
                const endAngle = currentAngle + sweep;
                currentAngle = endAngle;

                const d = describeDonutSlice(
                  center,
                  center,
                  outerRadius,
                  innerRadius,
                  startAngle,
                  endAngle
                );
                return (
                  <Path
                    key={
                      item.category_id !== null
                        ? `slice-${item.category_id}`
                        : `slice-uncat-${index}`
                    }
                    d={d}
                    fill={item.color || '#64748b'}
                    stroke="#111827"
                    strokeWidth={2}
                  />
                );
              })
            )}
          </G>
        </Svg>
        <View style={styles.pieCenterLabel} pointerEvents="none">
          <Text style={styles.pieCenterCaption}>Total</Text>
          <Text style={styles.pieCenterValue} numberOfLines={1}>
            {formatCompactInr(totalSpent)}
          </Text>
        </View>
      </View>
    </View>
  );
};

export interface SpendingBarChartProps {
  trends: SpendingTrendPoint[];
  height?: number;
}

/** SVG vertical bar graph displaying monthly or weekly spending trends. */
export const SpendingBarChart: React.FC<SpendingBarChartProps> = ({
  trends,
  height = 190,
}) => {
  const [containerWidth, setContainerWidth] = useState(0);

  const handleLayout = (event: LayoutChangeEvent) => {
    const nextWidth = Math.round(event.nativeEvent.layout.width);
    if (nextWidth > 0 && nextWidth !== containerWidth) {
      setContainerWidth(nextWidth);
    }
  };

  if (trends.length === 0) {
    return null;
  }

  const maxValue = Math.max(...trends.map((t) => Number(t.total) || 0), 1);
  const niceMax = maxValue * 1.15;

  const padLeft = 44;
  const padRight = 10;
  const padTop = 22;
  const padBottom = 30;
  const chartWidth = Math.max(containerWidth - padLeft - padRight, 1);
  const chartHeight = Math.max(height - padTop - padBottom, 1);

  const slotWidth = chartWidth / trends.length;
  const barWidth = Math.min(34, Math.max(12, slotWidth * 0.56));
  const yTicks = [0, 0.5, 1];

  return (
    <View style={styles.barContainer} onLayout={handleLayout}>
      {containerWidth > 0 ? (
        <Svg width={containerWidth} height={height}>
          {yTicks.map((ratio) => {
            const value = niceMax * ratio;
            const y = padTop + chartHeight - ratio * chartHeight;
            return (
              <G key={`tick-${ratio}`}>
                <Line
                  x1={padLeft}
                  y1={y}
                  x2={padLeft + chartWidth}
                  y2={y}
                  stroke={ratio === 0 ? '#cbd5e1' : '#e2e8f0'}
                  strokeWidth={1}
                  strokeDasharray={ratio === 0 ? undefined : '4,4'}
                />
                <SvgText
                  x={padLeft - 6}
                  y={y + 4}
                  fontSize={10}
                  fill="#94a3b8"
                  textAnchor="end"
                >
                  {formatCompactInr(value)}
                </SvgText>
              </G>
            );
          })}

          {trends.map((point, index) => {
            const total = Math.max(Number(point.total) || 0, 0);
            const barHeight = total > 0 ? Math.max((total / niceMax) * chartHeight, 3) : 0;
            const x = padLeft + index * slotWidth + (slotWidth - barWidth) / 2;
            const y = padTop + chartHeight - barHeight;
            const label = point.label
              .replace(/\b(\d{2})(\d{2})\b$/, '$2')
              .slice(0, 7);

            return (
              <G key={`${point.period_start}-${index}`}>
                {barHeight > 0 ? (
                  <>
                    <Rect
                      x={x}
                      y={y}
                      width={barWidth}
                      height={barHeight}
                      rx={5}
                      ry={5}
                      fill="#4f46e5"
                    />
                    <SvgText
                      x={x + barWidth / 2}
                      y={Math.max(y - 5, 11)}
                      fontSize={9}
                      fontWeight="600"
                      fill="#334155"
                      textAnchor="middle"
                    >
                      {formatCompactInr(total)}
                    </SvgText>
                  </>
                ) : null}
                <SvgText
                  x={x + barWidth / 2}
                  y={padTop + chartHeight + 16}
                  fontSize={10}
                  fill="#94a3b8"
                  textAnchor="middle"
                >
                  {label}
                </SvgText>
              </G>
            );
          })}
        </Svg>
      ) : (
        <View style={{ height }} />
      )}
    </View>
  );
};

const styles = StyleSheet.create({
  pieContainer: {
    alignItems: 'center',
    justifyContent: 'center',
    paddingVertical: 10,
  },
  pieCenterLabel: {
    position: 'absolute',
    top: 0,
    right: 0,
    bottom: 0,
    left: 0,
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: 18,
  },
  pieCenterCaption: {
    fontSize: 11,
    fontWeight: '600',
    color: '#94a3b8',
    textTransform: 'uppercase',
    letterSpacing: 0.4,
  },
  pieCenterValue: {
    fontSize: 17,
    fontWeight: '700',
    color: '#f8fafc',
    marginTop: 2,
  },
  barContainer: {
    width: '100%',
    paddingTop: 6,
  },
});
