import LottieView from "lottie-react-native";
import { useRef, useState } from "react";
import { Image, Platform, StyleSheet, View } from "react-native";
import Svg, { Path, Rect } from "react-native-svg";

// Match pop-splash.xml without scaling the small phone bitmap.
const rows = [
  ".xxxx..xxx..xxxx.",
  ".x..x.x...x.x..x.",
  ".x..x.x...x.x..x.",
  ".x..x.x...x.x..x.",
  ".xxxx.x...x.xxxx.",
  ".x....x...x.x....",
  ".x....x...x.x....",
  ".x.....xxx..x...."
];
const pixels = rows.flatMap((row, y) =>
  [...row].map((c, x) => c === "x" ? (
    <Rect key={y * 17 + x} x={x * 9} y={18 + y * 9} width={9} height={9}
      rx={2} fill="#ff6f00" stroke="#080808" strokeWidth={0.45} />
  ) : null)
);
const grid = "M9,0v111 M18,0v111 M27,0v111 M36,0v111 M45,0v111 M54,0v111 M63,0v111 M72,0v111 M81,0v111 M90,0v111 M99,0v111 M108,0v111 M117,0v111 M126,0v111 M135,0v111 M144,0v111 M153,0v111 M0,9h156 M0,18h156 M0,27h156 M0,36h156 M0,45h156 M0,54h156 M0,63h156 M0,72h156 M0,81h156 M0,90h156 M0,99h156 M0,108h156";

export function SplashLoadingScreen({ onImageLoad, onImageError }: {
  onImageLoad: () => void; onImageError: () => void;
}) {
  const [imageReady, setImageReady] = useState(false);
  const ready = useRef(false);
  const handleReady = () => {
    if (ready.current) return;
    ready.current = true;
    setImageReady(true);
    onImageLoad();
  };
  return (
    <View style={styles.container}>
      <View style={[styles.composition, { opacity: imageReady ? 1 : 0 }]}>
        {Platform.OS === "android" ? (
          <View style={styles.icon} onLayout={imageReady ? undefined : handleReady}>
            <Svg width={200} height={200} viewBox="0 0 156 111" preserveAspectRatio="xMidYMid meet">
              <Rect width={156} height={111} fill="#000" />
              <Path d={grid} stroke="#161616" strokeWidth={0.8} fill="none" />
              {pixels}
            </Svg>
          </View>
        ) : (
          <Image
            source={require("@/assets/images/splash-icon.png")}
            style={styles.icon}
            resizeMode="contain"
            fadeDuration={0}
            onLoad={handleReady}
            onError={onImageError}
          />
        )}
        <View style={styles.dotsContainer}>
          <LottieView
            source={require("@/assets/splash.json")}
            autoPlay
            loop
            style={styles.lottieDots}
          />
        </View>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
    backgroundColor: "#1a1a1a",
    alignItems: "center",
    justifyContent: "center",
  },
  composition: {
    width: "100%",
    height: "100%",
    alignItems: "center",
    justifyContent: "center",
  },
  icon: {
    width: 200,
    height: 200,
  },
  dotsContainer: {
    position: "absolute",
    top: "50%",
    marginTop: 140,
    width: 150,
    height: 50,
    justifyContent: "center",
    alignItems: "center",
  },
  lottieDots: {
    width: "100%",
    height: "100%",
  },
});
