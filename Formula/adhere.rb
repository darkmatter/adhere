class Adhere < Formula
  desc "Lint repositories and agent transcripts against plain-language rules"
  homepage "https://github.com/darkmatter/adhere"
  version "0.28.0"
  license "MIT"

  release_url = "https://github.com/darkmatter/adhere/releases/download/v#{version}"

  on_macos do
    on_arm do
      url "#{release_url}/adhere-Darwin-arm64", using: :nounzip
      sha256 "b9ba54760ebc9194a55d5bd4b2451c1bbb559eb7850b8b257d26fa13e75fd0b7"
    end
    on_intel do
      url "#{release_url}/adhere-Darwin-x86_64", using: :nounzip
      sha256 "36289abe346fc2ac03563c998aac6020dd186410ccb4fea1cd9baf750f0482c0"
    end
  end

  on_linux do
    on_arm do
      url "#{release_url}/adhere-Linux-aarch64", using: :nounzip
      sha256 "3173e3e3ed621bbcbc459b99aac08d674c3a19f8bc2432a097457acc4043c4f7"
    end
    on_intel do
      url "#{release_url}/adhere-Linux-x86_64", using: :nounzip
      sha256 "1e6b2629778ff6e4797df9de6f6f643148029bfde39779743f942b2de41e921e"
    end
  end

  resource "LICENSE" do
    url "#{release_url}/LICENSE", using: :nounzip
    sha256 "7672df636f15a86d8650d605dc7d052dffafce81245b2f85895690f0adc28ffe"
  end

  resource "THIRD_PARTY_NOTICES.txt" do
    url "#{release_url}/THIRD_PARTY_NOTICES.txt", using: :nounzip
    sha256 "a2e2893603b924bee5f52f22c9c41043935053e2140ac1eb24e1defead67f3c1"
  end

  def install
    bin.install File.basename(stable.url) => "adhere"
    (bin/"adhere").chmod 0o555
    doc.install resource("LICENSE"), resource("THIRD_PARTY_NOTICES.txt")
  end

  test do
    assert_equal "adhere v#{version}", shell_output("#{bin}/adhere --version").strip
  end
end
