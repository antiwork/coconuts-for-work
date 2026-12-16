import * as Haptics from "expo-haptics";
import type { ReactNode } from "react";
import { ActivityIndicator, Platform, Pressable, StyleSheet, Text, View, type ColorValue } from "react-native";
import Animated, { useAnimatedStyle, useSharedValue, withSpring } from "react-native-reanimated";
import {
  ageOf,
  agoOf,
  barHeights,
  costOf,
  isStale,
  sessionRows,
  sessionsLine,
  type BoardTile,
  type SessionRow,
  type Tile,
} from "@/lib/bento";
import { TARGET, useColors } from "@/lib/theme";

// What a tap on a tile, or on a row of it, opens.
export type Opened =
  { kind: "session"; id: string; title: string; display?: string; question?: string } | { kind: "link"; url: string };

const press = (act: () => void) => () => {
  if (Platform.OS !== "web") Haptics.selectionAsync();
  act();
};

// The card of a tile: as tall as what it holds, so the columns of the grid are offset. A card that opens something
// gives under the finger and springs back.
const Card = ({
  id,
  label,
  onPress,
  children,
}: {
  id: string;
  label: string;
  onPress?: () => void;
  children: ReactNode;
}) => {
  const colors = useColors();
  const pressed = useSharedValue(1);
  const pressing = useAnimatedStyle(() => ({ transform: [{ scale: pressed.get() }] }));
  const card = [styles.card, { backgroundColor: colors.row }];
  if (!onPress) {
    return (
      <View style={card} testID={`tile-${id}`}>
        {children}
      </View>
    );
  }
  return (
    <Animated.View style={pressing}>
      <Pressable
        accessibilityLabel={label}
        accessibilityRole="button"
        android_ripple={{ color: colors.separator, foreground: true }}
        onPress={press(onPress)}
        onPressIn={() => {
          pressed.set(withSpring(0.97, { damping: 18, stiffness: 320 }));
        }}
        onPressOut={() => {
          pressed.set(withSpring(1, { damping: 14, stiffness: 260 }));
        }}
        style={card}
        testID={`tile-${id}`}
      >
        {children}
      </Pressable>
    </Animated.View>
  );
};

// The name of a tile: a dot and the name, in the color of the tile.
const Caption = ({ title, color }: { title: string; color: ColorValue }) => (
  <View style={styles.caption}>
    <View style={[styles.dot, { backgroundColor: color }]} />
    <Text numberOfLines={2} style={[styles.captionText, { color }]}>
      {title}
    </Text>
  </View>
);

const Foot = ({ children }: { children: string }) => {
  const colors = useColors();
  return children ? (
    <Text numberOfLines={1} style={[styles.small, styles.foot, { color: colors.secondary }]}>
      {children}
    </Text>
  ) : null;
};

const Bars = ({ bars, color }: { bars: number[]; color: ColorValue }) => (
  <View style={styles.bars} accessibilityElementsHidden importantForAccessibility="no-hide-descendants">
    {barHeights(bars).map((height, index) => (
      <View
        key={index}
        style={[
          styles.bar,
          { height: `${height * 100}%`, backgroundColor: color, opacity: index === bars.length - 1 ? 1 : 0.35 },
        ]}
      />
    ))}
  </View>
);

const SessionLine = ({ row, now, open }: { row: SessionRow; now: number; open: (opened: Opened) => void }) => {
  const colors = useColors();
  const title = row.title ?? row.agent ?? "A session";
  const state = row.state === "working" ? "works" : "waits";
  const line = (
    <>
      <View style={[styles.state, { backgroundColor: row.state === "working" ? colors.violet : colors.separator }]} />
      <Text numberOfLines={1} style={[styles.body, styles.grow, { color: colors.text }]}>
        {title}
      </Text>
      <Text style={[styles.small, { color: colors.secondary }]}>{ageOf(row.since, now)}</Text>
    </>
  );
  if (!row.chat) {
    return (
      <View accessible accessibilityLabel={`${title}, ${state}`} style={styles.line}>
        {line}
      </View>
    );
  }
  const chat = row.chat;
  return (
    <Pressable
      accessibilityLabel={`${title}, ${state}. Open the session`}
      accessibilityRole="button"
      android_ripple={{ color: colors.separator }}
      onPress={press(() => open({ kind: "session", id: `${chat}:${row.thread ?? ""}`, title }))}
      style={({ pressed }) => [styles.line, pressed && Platform.OS !== "android" ? styles.pressed : null]}
      testID={`session-${chat}-${row.thread ?? ""}`}
    >
      {line}
    </Pressable>
  );
};

const toneOf = (colors: ReturnType<typeof useColors>, tone: string | undefined, accent: ColorValue) =>
  tone === "good" ? colors.good : tone === "bad" ? colors.destructive : tone === "warm" ? colors.warm : accent;

// The first tile of a board, drawn with the parts of the platform: the label, the number, the change, the bars, or
// the rows of a list.
const Board = ({ tile, accent }: { tile: BoardTile; accent: ColorValue }) => {
  const colors = useColors();
  if (tile.kind === "list") {
    const rows = (tile.rows ?? []).slice(0, 3);
    return (
      <>
        <View style={styles.between}>
          <Text numberOfLines={1} style={[styles.small, styles.grow, { color: colors.secondary }]}>
            {tile.label}
          </Text>
          {tile.count ? <Text style={[styles.count, { color: colors.text }]}>{tile.count}</Text> : null}
        </View>
        {rows.length === 0 ? (
          <Text style={[styles.body, { color: colors.secondary }]}>{tile.empty || "Nothing is here now."}</Text>
        ) : (
          rows.map((row, index) => (
            <View key={index} style={[styles.listed, index > 0 && { borderTopColor: colors.separator }]}>
              <Text numberOfLines={2} style={[styles.body, { color: row.urgent ? colors.destructive : colors.text }]}>
                {row.title}
              </Text>
              {row.detail ? (
                <Text numberOfLines={1} style={[styles.small, { color: colors.secondary }]}>
                  {row.detail}
                </Text>
              ) : null}
            </View>
          ))
        )}
      </>
    );
  }
  const noted = tile.delta ? tile.delta.text : (tile.note ?? "");
  const notedColor = tile.delta
    ? tile.delta.up === tile.delta.rise
      ? colors.good
      : colors.destructive
    : tile.note_tone === "good"
      ? colors.good
      : tile.note_tone === "bad"
        ? colors.destructive
        : colors.secondary;
  return (
    <>
      <Text numberOfLines={1} style={[styles.small, { color: colors.secondary }]}>
        {tile.label}
      </Text>
      <View style={styles.figure}>
        <View style={styles.grow}>
          <Text
            numberOfLines={1}
            adjustsFontSizeToFit
            style={[styles.number, { color: toneOf(colors, tile.tone, colors.text) }]}
          >
            {tile.value}
            {tile.unit ? <Text style={[styles.unit, { color: colors.secondary }]}>{` ${tile.unit}`}</Text> : null}
          </Text>
          {noted ? (
            <Text numberOfLines={2} style={[styles.small, { color: notedColor }]}>
              {tile.delta ? `${tile.delta.up ? "▲" : "▼"} ${noted}` : noted}
            </Text>
          ) : null}
        </View>
        {tile.bars && tile.bars.length > 1 ? <Bars bars={tile.bars} color={accent} /> : null}
      </View>
    </>
  );
};

const STATES = { working: "Working", ready: "", failed: "Not answered" };

export const TileView = ({
  tile,
  index,
  now,
  open,
  again,
}: {
  tile: Tile;
  index: number;
  now: number;
  open: (opened: Opened) => void;
  again: (id: string) => void;
}) => {
  const colors = useColors();
  if (tile.kind === "sending") {
    const { sending } = tile;
    return (
      <Card
        id={tile.id}
        label={`${sending.question}. ${sending.error ? `Not sent. ${sending.error} Send again` : "Sending to your Mac"}`}
        onPress={sending.error ? () => again(sending.id) : undefined}
      >
        <Caption title={sending.agent} color={colors.violet} />
        <Text numberOfLines={4} style={[styles.title, { color: colors.text }]}>
          {sending.question}
        </Text>
        <View style={styles.working}>
          {sending.error ? null : <ActivityIndicator size="small" color={colors.violet} />}
          <Text
            numberOfLines={3}
            style={[styles.small, styles.grow, { color: sending.error ? colors.destructive : colors.secondary }]}
          >
            {sending.error ? `${sending.error} Tap to send it again.` : "Working"}
          </Text>
        </View>
      </Card>
    );
  }
  if (tile.kind === "asked") {
    const { widget } = tile;
    const state = widget.state ?? "ready";
    const lead = widget.display?.tiles[0];
    const accent =
      widget.display?.accent === "green"
        ? colors.good
        : widget.display?.accent === "blue"
          ? colors.tint
          : colors.violet;
    const words = state === "failed" ? (widget.reason ?? STATES.failed) : (widget.line ?? "");
    const foot = [
      state === "working" ? "" : agoOf(widget.as_of, now),
      tile.mine ? "" : widget.by?.name,
      costOf(widget.cost),
    ];
    return (
      <Card
        id={tile.id}
        label={`${widget.title}. ${STATES[state] || words}. Open the session`}
        onPress={() =>
          open({
            kind: "session",
            id: widget.id,
            title: widget.title,
            display: widget.page ?? "",
            question: widget.title,
          })
        }
      >
        <Caption title={widget.title} color={accent} />
        {lead ? (
          <Board tile={lead} accent={accent} />
        ) : state === "working" ? null : words ? (
          <Text numberOfLines={6} style={[styles.body, { color: state === "failed" ? colors.secondary : colors.text }]}>
            {words}
          </Text>
        ) : (
          <Text style={[styles.body, { color: colors.secondary }]}>Open to see it</Text>
        )}
        {state === "working" ? (
          <View style={styles.working}>
            <ActivityIndicator size="small" color={colors.violet} />
            <Text style={[styles.small, styles.grow, { color: colors.secondary }]}>Working</Text>
          </View>
        ) : null}
        <Foot>{foot.filter(Boolean).join(" · ")}</Foot>
      </Card>
    );
  }
  if (tile.kind === "sessions") {
    const { sessions } = tile;
    const rows = sessionRows(sessions);
    const more = sessions.items.length - rows.length;
    const count = sessions.working || sessions.waiting;
    return (
      <Card id={tile.id} label="">
        <Caption title={tile.widget.title} color={colors.violet} />
        <Text accessibilityRole="header" style={[styles.body, { color: colors.secondary }]}>
          {count > 0 ? <Text style={[styles.number, { color: colors.text }]}>{`${count} `}</Text> : null}
          {sessionsLine(sessions)}
        </Text>
        {rows.map((row, at) => (
          <SessionLine key={at} row={row} now={now} open={open} />
        ))}
        {more > 0 ? <Foot>{`and ${more} more`}</Foot> : null}
      </Card>
    );
  }
  if (tile.kind === "top_priority") {
    const { top } = tile;
    const words =
      top.state === "signed_out"
        ? "Sign in to GitHub to see your top priority here."
        : top.state === "unread"
          ? "Your Mac did not reach GitHub."
          : "No open issue waits for you.";
    const url = top.state === "ok" ? top.url : undefined;
    return (
      <Card
        id={tile.id}
        label={top.state === "ok" ? `Top priority. ${top.title}. Open the issue` : `Top priority. ${words}`}
        onPress={url ? () => open({ kind: "link", url }) : undefined}
      >
        <Caption title={tile.widget.title} color={colors.destructive} />
        {top.state === "ok" ? (
          <>
            <Text numberOfLines={4} style={[styles.title, { color: colors.text }]}>
              {top.title}
            </Text>
            <Foot>{`${top.repository}#${top.number}`}</Foot>
          </>
        ) : (
          <Text style={[styles.body, { color: colors.secondary }]}>{words}</Text>
        )}
      </Card>
    );
  }
  const { display, widget } = tile;
  const accent =
    display.accent === "green"
      ? colors.good
      : display.accent === "blue"
        ? colors.tint
        : display.accent === "violet"
          ? colors.violet
          : colors.accents[index % colors.accents.length];
  const lead = display.tiles[0];
  const next = widget.size === "small" ? [] : display.tiles.slice(1, widget.size === "large" ? 3 : 2);
  const ago = agoOf(display.updated_at, now);
  const stale = isStale(display.updated_at, now);
  return (
    <Card
      id={tile.id}
      label={`${display.title}. ${lead ? `${lead.label}: ${lead.value ?? lead.count ?? ""}` : ""}. Open`}
      onPress={() => open({ kind: "session", id: tile.id, title: display.title, display: display.key })}
    >
      <Caption title={display.title} color={accent} />
      {lead ? (
        <>
          <Board tile={lead} accent={accent} />
          {next
            .filter((one) => one.kind !== "list")
            .map((one) => (
              <View key={one.id} style={[styles.between, styles.also, { borderTopColor: colors.separator }]}>
                <Text numberOfLines={1} style={[styles.small, styles.grow, { color: colors.secondary }]}>
                  {one.label}
                </Text>
                <Text numberOfLines={1} style={[styles.value, { color: colors.text }]}>
                  {one.value}
                  {one.unit ? ` ${one.unit}` : ""}
                </Text>
              </View>
            ))}
        </>
      ) : (
        <Text style={[styles.body, { color: colors.secondary }]}>Open to see it</Text>
      )}
      <Foot>{[stale && ago ? `Stale · ${ago}` : ago, display.agent].filter(Boolean).join(" · ")}</Foot>
    </Card>
  );
};

// The tiles of the grid before the Mac answered, in the shape of the grid to come.
export const GHOSTS = [148, 196, 132, 172, 164, 120].map((height, index) => ({ id: `ghost-${index}`, height }));

export const Ghost = ({ height }: { height: number }) => {
  const colors = useColors();
  return (
    <View
      accessibilityElementsHidden
      importantForAccessibility="no-hide-descendants"
      style={[styles.card, { height, backgroundColor: colors.row }]}
    >
      <View style={[styles.ghost, { backgroundColor: colors.field, width: "45%" }]} />
      <View style={[styles.ghost, { backgroundColor: colors.field, width: "90%", marginTop: 8 }]} />
      <View style={[styles.ghost, { backgroundColor: colors.field, width: "60%" }]} />
    </View>
  );
};

const styles = StyleSheet.create({
  card: { borderRadius: 22, borderCurve: "continuous", padding: 14, gap: 6, overflow: "hidden" },
  caption: { flexDirection: "row", alignItems: "flex-start", gap: 6, marginBottom: 2 },
  captionText: { fontSize: 13, lineHeight: 18, fontWeight: "600", flexShrink: 1 },
  dot: { width: 8, height: 8, borderRadius: 4, marginTop: 5 },
  grow: { flex: 1 },
  title: { fontSize: 17, lineHeight: 22, fontWeight: "600" },
  body: { fontSize: 15, lineHeight: 20 },
  small: { fontSize: 13, lineHeight: 18 },
  foot: { marginTop: 4 },
  number: { fontSize: 28, lineHeight: 34, fontWeight: "700", fontVariant: ["tabular-nums"] },
  unit: { fontSize: 15, fontWeight: "400" },
  value: { fontSize: 15, lineHeight: 20, fontWeight: "600", fontVariant: ["tabular-nums"] },
  count: { fontSize: 15, lineHeight: 20, fontWeight: "700", fontVariant: ["tabular-nums"] },
  figure: { flexDirection: "row", alignItems: "flex-end", gap: 10 },
  bars: { flexDirection: "row", alignItems: "flex-end", gap: 3, height: 40, width: 64 },
  bar: { flex: 1, borderRadius: 2 },
  between: { flexDirection: "row", alignItems: "center", gap: 8 },
  also: { paddingTop: 6, borderTopWidth: StyleSheet.hairlineWidth },
  listed: { paddingTop: 6, borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: "transparent" },
  line: {
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
    minHeight: TARGET,
    marginHorizontal: -6,
    paddingHorizontal: 6,
    borderRadius: 10,
  },
  pressed: { opacity: 0.5 },
  state: { width: 8, height: 8, borderRadius: 4 },
  working: { flexDirection: "row", alignItems: "center", gap: 8, marginTop: 2 },
  ghost: { height: 10, borderRadius: 5 },
});
