import com.lexiflow.modules.review.fsrs.FsrsEngine;
import com.lexiflow.modules.review.fsrs.FsrsParameters;
import java.io.*;
import java.nio.charset.StandardCharsets;
import java.util.*;

/** Batch protocol invoking the actual project engine; no copied FSRS formulas. */
public class FsrsBenchmarkBridge {
    public static void main(String[] args) throws Exception {
        Locale.setDefault(Locale.US);
        FsrsParameters parameters = new FsrsParameters();
        parameters.setRequestRetention(0.90);
        FsrsEngine engine = new FsrsEngine(parameters);
        BufferedReader reader = new BufferedReader(new InputStreamReader(System.in, StandardCharsets.UTF_8));
        PrintWriter writer = new PrintWriter(new OutputStreamWriter(System.out, StandardCharsets.UTF_8));
        String header;
        while ((header = reader.readLine()) != null) {
            int n = Integer.parseInt(header);
            List<String> requests = new ArrayList<>();
            for (int i=0; i<n; i++) requests.add(reader.readLine());
            for (String request : requests) {
                String[] v = request.split(",");
                var result = engine.schedule(Double.parseDouble(v[0]), Double.parseDouble(v[1]),
                    Integer.parseInt(v[2]), Integer.parseInt(v[3]), Double.parseDouble(v[4]));
                writer.printf("%.8f,%.8f,%d,%.8f%n", result.getStability(), result.getDifficulty(),
                    result.getState(), result.getScheduledDays());
            }
            writer.flush();
        }
    }
}
